import * as assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { test } from 'node:test';
import { buildExcludeGlobs, parseGitignore, parsePattern, patternToFileGlobs } from '../gitignoreParser';

function tempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'gitignored-'));
}

test('parseGitignore converts patterns and skips comments, blanks and negations', () => {
  const dir = tempDir();
  fs.writeFileSync(path.join(dir, '.gitignore'), '# c\r\n\r\nnode_modules/\r\n/dist\r\n*.log\r\nfoo/bar\r\n**/tmp\r\n!keep.log\r\n/\r\n');
  assert.deepEqual(parseGitignore(dir), ['**/node_modules', 'dist', '**/*.log', 'foo/bar', '**/tmp']);
});

test('parseGitignore returns nothing without a .gitignore', () => {
  assert.deepEqual(parseGitignore(tempDir()), []);
});

test('file globs select the same files as Git', () => {
  const dir = tempDir();
  const files = ['foo/bar', 'x/foo/bar', 'a.log', 'x/a.log', 'build/a', 'x/build/a', 'x/build2/a', 'lib/deep/er/a', 'x/lib/a'];
  for (const f of files) {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.writeFileSync(path.join(dir, f), '');
  }
  execFileSync('git', ['init', '-q'], { cwd: dir });
  for (const line of ['foo/bar', '/foo/bar', '*.log', '/*.log', 'build', 'build/', '/build/', 'build*', 'lib/**', '**/lib', '**/foo/bar', 'x/build/']) {
    fs.writeFileSync(path.join(dir, '.gitignore'), line + '\n');
    const expected = execFileSync('git', ['ls-files', '-oi', '--exclude-standard'], { cwd: dir, encoding: 'utf8' }).split('\n').filter(Boolean).sort();
    const globs = patternToFileGlobs(parsePattern(line)!);
    const actual = files.filter(f => globs.some(g => path.matchesGlob(f, g))).sort();
    assert.deepEqual(actual, expected, line);
  }
});

test('keepVisible drops rules it fully covers', () => {
  assert.deepEqual(buildExcludeGlobs(['**/.env', '**/dist'], ['.env']), ['**/dist', '!**/.env']);
  assert.deepEqual(buildExcludeGlobs(['**/.env.local', '.env', 'config/.env', '**/dist'], ['.env*']), ['**/dist', '!**/.env*']);
  assert.deepEqual(buildExcludeGlobs(['config/a.json', '**/dist'], ['config/']), ['**/dist', '!**/config']);
});

test('keepVisible does not drop broader or unrelated rules', () => {
  assert.deepEqual(buildExcludeGlobs(['**/.env*'], ['.env']), ['**/.env*', '!**/.env']);
  assert.deepEqual(buildExcludeGlobs(['**/.env'], ['/.env']), ['**/.env', '!.env']);
  assert.deepEqual(buildExcludeGlobs(['**/xenv'], ['.env']), ['**/xenv', '!**/.env']);
});

test('keepVisible tolerates blank, comment and malformed entries', () => {
  assert.deepEqual(buildExcludeGlobs(['**/a'], ['', '# x', '/']), ['**/a']);
  assert.deepEqual(buildExcludeGlobs(['**/a'], ['[z-a]']), ['**/a', '!**/[z-a]']);
});

test('no exceptions are added when nothing is hidden', () => {
  assert.deepEqual(buildExcludeGlobs([], ['.env']), []);
});
