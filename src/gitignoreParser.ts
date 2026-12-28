import * as fs from 'fs';
import * as path from 'path';

export interface ParsedPattern {
  raw: string;
  isNegation: boolean;
  /** Only matches relative to the .gitignore's own folder (leading or middle slash). */
  anchored: boolean;
  directoryOnly: boolean;
  body: string;
  isGlob: boolean;
}

export function parsePattern(line: string): ParsedPattern | null {
  const raw = line.trim();
  if (!raw || raw.startsWith('#')) { return null; }
  const isNegation = raw.startsWith('!');
  const original = isNegation ? raw.slice(1) : raw;
  const directoryOnly = original.endsWith('/');
  const body = original.replace(/^\//, '').replace(/\/$/, '');
  // Git treats a slash at the start or in the middle as "relative to this .gitignore".
  const anchored = (original.startsWith('/') || body.includes('/')) && !body.startsWith('**/');
  return { raw, isNegation, anchored, directoryOnly, body, isGlob: /[*?[]/.test(body) };
}

export function patternToGlob({ anchored, body }: ParsedPattern): string {
  return anchored || body.startsWith('**/') ? body : `**/${body}`;
}

/** Globs for every file a pattern ignores, including the contents of matched folders. */
export function patternToFileGlobs(pattern: ParsedPattern): string[] {
  if (!pattern.body) { return []; }
  const glob = patternToGlob(pattern);
  if (glob.endsWith('/**')) { return [glob]; }
  return pattern.directoryOnly ? [`${glob}/**`] : [glob, `${glob}/**`];
}

function globToRegExp(glob: string): RegExp {
  const source = glob.replace(/\*\*\/|\*\*|\*|\?|\[!?[^\]]+\]|[\\^$.|+(){}[\]]/g, token => {
    if (token === '**/') { return '(?:.*/)?'; }
    if (token === '**') { return '.*'; }
    if (token === '*') { return '[^/]*'; }
    if (token === '?') { return '[^/]'; }
    if (token.length > 2 && token.startsWith('[')) {
      return token.replace(/^\[!/, '[^').replace(/\\/g, '\\\\');
    }
    return `\\${token}`;
  });
  return new RegExp(`^${source}(?:/.*)?$`);
}

function keepCoversGlob(keepGlob: string, ignoredGlob: string): boolean {
  if (keepGlob === ignoredGlob) { return true; }
  const floating = ignoredGlob.startsWith('**/');
  if (floating && !keepGlob.startsWith('**/')) { return false; }
  const literal = floating ? ignoredGlob.slice(3) : ignoredGlob;
  if (/[*?[]/.test(literal)) { return false; }
  try {
    return globToRegExp(keepGlob).test(literal);
  } catch {
    return false; // malformed character class, e.g. [z-a]
  }
}

/**
 * Builds the files.exclude keys to inject.
 *
 * Rules fully covered by `keepVisible` are dropped, which works on every VS Code version.
 * Broader rules (keep `.env`, ignore `.env*`) also need a `!` exception. Newer VS Code
 * versions honour it; older ones treat it as a literal name that matches nothing.
 */
export function buildExcludeGlobs(ignored: string[], keepVisible: string[]): string[] {
  const keep = keepVisible
    .map(parsePattern)
    .filter((p): p is ParsedPattern => p !== null && p.body !== '')
    .map(patternToGlob);
  const remaining = ignored.filter(glob => !keep.some(k => keepCoversGlob(k, glob)));
  if (remaining.length === 0) { return []; }
  return [...new Set([...remaining, ...keep.map(k => `!${k}`)])];
}

export function parseGitignore(root: string): string[] {
  const resolvedRoot = path.resolve(root);
  // amazonq-ignore-next-line
  const gitignorePath = path.join(resolvedRoot, '.gitignore');
  if (!fs.existsSync(gitignorePath)) { return []; }

  // amazonq-ignore-next-line
  return fs.readFileSync(gitignorePath, 'utf8')
    .split('\n')
    .map(parsePattern)
    .filter((p): p is ParsedPattern => p !== null && !p.isNegation && p.body !== '')
    .map(patternToGlob);
}
