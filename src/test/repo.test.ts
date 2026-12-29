import * as assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { test } from 'node:test';
import { openRepository } from '../git';
import { auditRepository, findDuplicateRules, ruleForPath, stopTracking } from '../healthAudit';
import { computeImpact, loadBaseline } from '../impact';

function makeRepo(files: Record<string, string>, tracked: string[] = []): string {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'gitignored-test-')));
  for (const [name, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), content);
  }
  execFileSync('git', ['init', '-q'], { cwd: dir });
  if (tracked.length) { execFileSync('git', ['add', '-f', '--', ...tracked], { cwd: dir }); }
  return dir;
}

const git = (dir: string, ...args: string[]) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' });

test('duplicates are found, but not across an opposite rule', () => {
  assert.deepEqual(findDuplicateRules('a\r\n# a\r\nb\r\na\r\n'), [{ line: 3, firstLine: 0, pattern: 'a' }]);
  assert.deepEqual(findDuplicateRules('a\n!a\na\n'), []);
  assert.deepEqual(findDuplicateRules('foo\nfoo/\n/foo\n'), []);
});

test('audit reports each kind of problem', async () => {
  const dir = makeRepo({
    '.gitignore': '*.log\n/dist/\nnothing\n!keep.log\n*.log\n',
    'sub/.gitignore': 'deep/*.tmp\nunused-here\n',
    'debug.log': '', 'logs/only.log': '', 'dist/a.js': '', 'sub/deep/z.tmp': '',
    '.env.local': '', '.env.example': '', 'certs/Server.PEM': '', 'config/.env': '', 'a.txt': ''
  }, ['debug.log', 'config/.env', '.gitignore']);
  const report = await auditRepository(await openRepository('git', dir));
  assert.deepEqual(report, {
    trackedSecrets: ['config/.env'],
    exposedSecrets: ['.env.local', 'certs/Server.PEM'],
    trackedIgnored: ['debug.log'],
    duplicates: [],
    unused: [
      { file: '.gitignore', line: 0, pattern: '*.log' },
      { file: '.gitignore', line: 2, pattern: 'nothing' },
      { file: 'sub/.gitignore', line: 1, pattern: 'unused-here' }
    ]
  });
});

test('audit does not call the first copy of a used duplicate unused', async () => {
  const dir = makeRepo({ '.gitignore': '*.log\n*.log\n', 'a.log': '' });
  const report = await auditRepository(await openRepository('git', dir));
  assert.deepEqual(report.duplicates, [{ file: '.gitignore', line: 1, firstLine: 0, pattern: '*.log' }]);
  assert.deepEqual(report.unused, []);
});

test('audit of a subfolder reports only that folder', async () => {
  const dir = makeRepo({ '.gitignore': 'nothing\n', '.env': '', 'app/.env': '', 'app/.gitignore': 'x\n' });
  const report = await auditRepository(await openRepository('git', path.join(dir, 'app')));
  assert.deepEqual(report.exposedSecrets, ['app/.env']);
  assert.deepEqual(report.unused.map(u => u.file), ['app/.gitignore']);
});

test('audit works in an empty repository, and fails clearly outside one', async () => {
  const report = await auditRepository(await openRepository('git', makeRepo({})));
  assert.ok(Object.values(report).every(list => list.length === 0));
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'gitignored-test-'));
  await assert.rejects(openRepository('git', outside), /not a git repository/i);
});

test('stopTracking keeps the local file', async () => {
  const dir = makeRepo({ 'we[i]rd*.env': 'x', 'weird1.env': 'y' }, ['we[i]rd*.env', 'weird1.env']);
  await stopTracking(await openRepository('git', dir), 'we[i]rd*.env');
  assert.equal(git(dir, 'ls-files').trim(), 'weird1.env');
  assert.ok(fs.existsSync(path.join(dir, 'we[i]rd*.env')));
});

test('ruleForPath ignores exactly that path', () => {
  const names = ['a b/.env', 'we[i]rd*.env', '#x', '!y', 'end '];
  const dir = makeRepo(Object.fromEntries([...names, 'sub/.env', 'weird1.env'].map(n => [n, ''])));
  fs.writeFileSync(path.join(dir, '.gitignore'), names.map(ruleForPath).join('\n') + '\n');
  const ignored = git(dir, 'ls-files', '-oi', '--exclude-standard', '-z').split('\0').filter(Boolean);
  assert.deepEqual(ignored.sort(), [...names].sort());
});

test('impact equals what Git reports after a real save', async () => {
  const files = {
    '.gitignore': 'node_modules\nbuild/\n*.log\n', 'sub/.gitignore': 'local\n',
    'a.txt': '', 'b.json': '', 'tracked.json': '', 'tracked.log': '', 'x.log': '', 'logs/y.log': '',
    'build/keep': '', 'build/sub/f': '', 'build/sub/.gitignore': 'f\n', 'node_modules/p/i.js': '', 'sub/local': '', 'sub/c.json': ''
  };
  const edits: [string, string][] = [
    ['.gitignore', 'node_modules\nbuild/\n*.log\n*.json\n'],
    ['.gitignore', 'node_modules\nbuild/*\n!build/keep\n*.log\n'],
    ['.gitignore', 'node_modules\n'],
    ['.gitignore', ''],
    ['.gitignore', 'node_modules/\nbuild\n*.log\n'],
    ['.gitignore', '*\n!sub/\n!*.json\n'],
    ['sub/.gitignore', '*.json\n'],
    ['new/.gitignore', '*\n']
  ];
  for (const [file, text] of edits) {
    const dir = makeRepo(files, ['tracked.json', 'tracked.log', '.gitignore']);
    const list = (...args: string[]) => git(dir, 'ls-files', '-z', ...args).split('\0').filter(Boolean);
    const snapshot = () => ({ visible: list('-o', '--exclude-standard'), tracked: list('-ci', '--exclude-standard') });
    const before = snapshot();
    const repo = await openRepository('git', dir);
    const impact = await computeImpact(repo, await loadBaseline(repo), file, text);
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    fs.writeFileSync(path.join(dir, file), text);
    const after = snapshot();
    const added = (a: string[], b: string[]) => b.filter(f => !a.includes(f) && f !== file).sort();
    assert.deepEqual(
      { ignored: impact.ignored.filter(f => f !== file).sort(), stillTracked: impact.stillTracked.sort(), revealed: impact.revealed.sort() },
      { ignored: added(after.visible, before.visible), stillTracked: list('-ci', '--exclude-standard').filter(f => !before.tracked.includes(f)).sort(), revealed: added(before.visible, after.visible) },
      JSON.stringify([file, text])
    );
  }
  assert.deepEqual(fs.readdirSync(os.tmpdir()).filter(f => /^gitignored-(?!test-)/.test(f) && fs.existsSync(path.join(os.tmpdir(), f, 'sub/.gitignore'))), []);
});

test('impact can be cancelled', async () => {
  const repo = await openRepository('git', makeRepo({ '.gitignore': '', a: '' }));
  await assert.rejects(computeImpact(repo, await loadBaseline(repo), '.gitignore', 'a', AbortSignal.abort()), { name: 'AbortError' });
});
