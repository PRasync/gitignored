import * as assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { test } from 'node:test';
import { keepVisibleToExceptions, parsePattern, patternToFileGlobs } from '../gitignoreParser';

function tempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'gitignored-'));
}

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

test('keepVisible becomes exceptions, ignoring blanks, comments and duplicates', () => {
  assert.deepEqual(
    keepVisibleToExceptions(['.env', '!.env', '/local.json', 'config/dev/', '', '# x', '/']),
    ['!**/.env', '!local.json', '!config/dev']
  );
});
