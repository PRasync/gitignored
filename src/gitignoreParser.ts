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

/**
 * Turns keepVisible patterns into `!` exceptions for files.exclude, which also override .gitignore.
 * VS Code versions without exception support treat them as literal names that match nothing.
 */
export function keepVisibleToExceptions(keepVisible: string[]): string[] {
  const globs = keepVisible
    .map(parsePattern)
    .filter((p): p is ParsedPattern => p !== null && p.body !== '')
    .map(patternToGlob);
  return [...new Set(globs)].map(glob => `!${glob}`);
}
