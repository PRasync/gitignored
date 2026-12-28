import * as vscode from 'vscode';
import { parsePattern, patternToFileGlobs } from './gitignoreParser';

const MATCH_LIMIT = 1000;
const FRESH_MS = 30_000;
const MAX_CACHED = 1000;
const MAX_SEARCHES = 4;

/** Counts depend on the files, not on the .gitignore text, so typing never invalidates them. */
const countCache = new Map<string, { count: number; at: number }>();

export function clearCounts(): void { countCache.clear(); }

function describeGitignorePattern(line: string): string {
  const p = parsePattern(line);
  if (!p) { return ''; }
  const { isNegation, anchored, directoryOnly, body, isGlob } = p;

  const sentences: string[] = [];
  if (isNegation) {
    sentences.push(`Negation: re-includes \`${body}\` even if a previous rule excluded it.`);
  }

  const kind = directoryOnly ? 'directories' : 'files or directories';
  const verb = isGlob ? 'like' : 'named';
  if (!body) {
    sentences.push('Matches nothing: the pattern has no name.');
  } else if (anchored) {
    sentences.push(`Matches \`${body}\` relative to the folder containing this file.`);
  } else {
    sentences.push(`Matches ${kind} ${verb} \`${body.replace(/^\*\*\//, '')}\` at any depth.`);
  }

  const details: string[] = [];
  if (anchored) { details.push('Anchored: a slash at the start or in the middle ties it to this folder.'); }
  if (directoryOnly) { details.push('Directory-only: applies to folders and their contents.'); }
  if (body.includes('**')) { details.push('`**` matches across directory boundaries at any depth.'); }
  if (body.includes('*') && !body.includes('**')) { details.push('`*` matches any string except path separators.'); }
  if (body.includes('?')) { details.push('`?` matches exactly one character.'); }
  if (body.includes('[')) { details.push('Character classes like `[abc]` match any one of the listed characters.'); }

  return sentences.join(' ') + (details.length ? '\n\n' + details.map(d => `- ${d}`).join('\n') : '');
}

async function resolvePatternMatches(line: string, base: vscode.Uri, token?: vscode.CancellationToken): Promise<number> {
  const pattern = parsePattern(line);
  if (!pattern) { return 0; }

  // One search per pattern where possible: each search starts a process.
  const globs = patternToFileGlobs(pattern);
  const searches = globs.length > 1 && !globs.some(g => /[{},]/.test(g)) ? [`{${globs.join(',')}}`] : globs;

  const found = new Set<string>();
  for (const glob of searches) {
    // null: ignore files.exclude, otherwise excluded files are missing from the count.
    const matches = await vscode.workspace.findFiles(new vscode.RelativePattern(base, glob), null, MATCH_LIMIT, token);
    for (const uri of matches) {
      if (!uri.path.includes('/.git/')) { found.add(uri.toString()); }
    }
  }
  return Math.min(found.size, MATCH_LIMIT);
}

function cacheKey(line: string, document: vscode.TextDocument): string {
  return `${vscode.Uri.joinPath(document.uri, '..').toString()}\n${line}`;
}

async function countPatternMatches(line: string, document: vscode.TextDocument, token?: vscode.CancellationToken): Promise<number | undefined> {
  const key = cacheKey(line, document);
  const cached = countCache.get(key);
  if (cached && Date.now() - cached.at < FRESH_MS) { return cached.count; }
  const count = await resolvePatternMatches(line, vscode.Uri.joinPath(document.uri, '..'), token);
  if (token?.isCancellationRequested) { return undefined; }
  if (countCache.size >= MAX_CACHED) { countCache.clear(); }
  countCache.set(key, { count, at: Date.now() });
  return count;
}

function formatCount(count: number): string {
  return `${count === MATCH_LIMIT ? `${MATCH_LIMIT}+` : count} file${count === 1 ? '' : 's'}`;
}

function countLabel(count: number | undefined): string {
  if (count === undefined) { return '⟵ counting…'; }
  return count === 0 ? '⟵ no matches' : `⟵ ${formatCount(count)}`;
}

export async function updateGitignoreDecorations(
  editor: vscode.TextEditor,
  decoration: vscode.TextEditorDecorationType,
  token: vscode.CancellationToken
): Promise<void> {
  const { document } = editor;
  if (document.languageId !== 'ignore' || !vscode.workspace.getWorkspaceFolder(document.uri)) { return; }

  const lines: { text: string; range: vscode.Range; count?: number }[] = [];
  for (let i = 0; i < document.lineCount; i++) {
    const { text: content, range } = document.lineAt(i);
    const text = content.trim();
    if (!text || text.startsWith('#')) { continue; }
    // Known counts show at once, even while they are refreshed.
    lines.push({ text, range, count: countCache.get(cacheKey(text, document))?.count });
  }

  const render = () => {
    if (token.isCancellationRequested) { return; }
    editor.setDecorations(decoration, lines.map(({ range, count }) => ({
      range, renderOptions: { after: { contentText: countLabel(count) } }
    })));
  };
  render();

  const queue = [...lines];
  const worker = async () => {
    for (let line = queue.shift(); line && !token.isCancellationRequested; line = queue.shift()) {
      const count = await countPatternMatches(line.text, document, token);
      if (count !== undefined && count !== line.count) {
        line.count = count;
        render();
      }
    }
  };
  await Promise.all(Array.from({ length: MAX_SEARCHES }, worker));
}

export async function createGitignoreHover(document: vscode.TextDocument, position: vscode.Position, token: vscode.CancellationToken): Promise<vscode.Hover | null> {
  const { text, range } = document.lineAt(position.line);
  const pattern = text.trim();
  const description = describeGitignorePattern(pattern);
  if (!description) { return null; }

  const contents = new vscode.MarkdownString(`**Pattern:** \`${pattern}\`\n\n${description}`);
  if (vscode.workspace.getWorkspaceFolder(document.uri)) {
    const count = await countPatternMatches(pattern, document, token);
    if (count === undefined) { return null; }
    contents.appendMarkdown(`\n\n**Matches:** ${count === 0 ? 'no files' : formatCount(count)}`);
  }
  return new vscode.Hover(contents, range);
}
