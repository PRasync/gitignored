import { spawn } from 'child_process';

export class GitError extends Error {
  constructor(message: string, readonly exitCode: number | null) { super(message); }
}

export interface GitOptions {
  input?: string;
  signal?: AbortSignal;
  /** Exit codes that are not failures. check-ignore uses 1 for "no matches". */
  okCodes?: number[];
}

export type Git = (args: string[], options?: GitOptions) => Promise<string>;

export function createGit(gitPath: string, cwd: string): Git {
  return (args, { input, signal, okCodes = [0] } = {}) => new Promise((resolve, reject) => {
    // Optional locks off: never block a Git command the user runs at the same time.
    const child = spawn(gitPath, args, { cwd, signal, windowsHide: true, env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' } });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    child.stdout.on('data', chunk => out.push(chunk));
    child.stderr.on('data', chunk => err.push(chunk));
    child.on('error', reject);
    child.on('close', code => {
      if (code !== null && okCodes.includes(code)) {
        resolve(Buffer.concat(out).toString('utf8'));
      } else {
        reject(new GitError(Buffer.concat(err).toString('utf8').trim() || `git exited with code ${code}`, code));
      }
    });
    child.stdin.on('error', () => { /* git exited early; 'close' reports why */ });
    child.stdin.end(input ?? '');
  });
}

export interface Repository {
  git: Git;
  /** Absolute path of the working tree. All other paths are relative to it, with forward slashes. */
  root: string;
  gitDir: string;
  /** Path from the root to the folder that was opened: '' or 'some/folder/'. */
  prefix: string;
}

export async function openRepository(gitPath: string, folder: string): Promise<Repository> {
  const out = await createGit(gitPath, folder)(['rev-parse', '--show-toplevel', '--absolute-git-dir', '--show-prefix']);
  const [root, gitDir, prefix = ''] = out.split('\n');
  return { git: createGit(gitPath, root), root, gitDir, prefix };
}

export function splitNul(output: string): string[] {
  return output.split('\0').filter(Boolean);
}

export async function listFiles(git: Git, args: string[], signal?: AbortSignal): Promise<string[]> {
  return [...new Set(splitNul(await git(['ls-files', '-z', ...args], { signal })))];
}

/** Ignored files, with fully ignored folders collapsed to one entry ending in '/'. */
export async function listIgnored(git: Git, signal?: AbortSignal): Promise<string[]> {
  const entries = await listFiles(git, ['-o', '-i', '--exclude-standard', '--directory'], signal);
  // Git also lists a folder that merely holds ignored files, right before those files.
  return entries.filter((entry, i) => !(entry.endsWith('/') && entries[i + 1]?.startsWith(entry)));
}

export interface RuleMatch {
  path: string;
  /** Deciding rule, or undefined when no rule matches. */
  rule?: { source: string; line: number; pattern: string };
  ignored: boolean;
}

/** Asks Git which rule decides each path. */
export async function matchRules(git: Git, paths: string[], signal?: AbortSignal, globalArgs: string[] = []): Promise<RuleMatch[]> {
  if (paths.length === 0) { return []; }
  const out = await git(
    [...globalArgs, 'check-ignore', '--no-index', '-v', '-n', '-z', '--stdin'],
    { input: paths.join('\0') + '\0', signal, okCodes: [0, 1] }
  );
  const fields = out.split('\0');
  const matches: RuleMatch[] = [];
  for (let i = 0; i + 3 < fields.length; i += 4) {
    const [source, line, pattern, path] = fields.slice(i, i + 4);
    matches.push({
      path,
      rule: pattern ? { source, line: Number(line), pattern } : undefined,
      ignored: pattern !== '' && !pattern.startsWith('!')
    });
  }
  return matches;
}
