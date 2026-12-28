import * as vscode from 'vscode';
import { parsePattern, patternToFileGlobs } from './gitignoreParser';

export const countCache = new Map<string, number>();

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

async function resolvePatternMatches(line: string, base: vscode.Uri, limit: number): Promise<number> {
  const pattern = parsePattern(line);
  if (!pattern) { return 0; }

  const found = new Set<string>();
  for (const glob of patternToFileGlobs(pattern)) {
    // null: ignore files.exclude, otherwise every count drops to 0 while files are hidden.
    const matches = await vscode.workspace.findFiles(new vscode.RelativePattern(base, glob), null, limit);
    for (const uri of matches) {
      if (uri.path.includes('/.git/')) { continue; }
      found.add(uri.toString());
      if (found.size >= limit) { return limit; }
    }
  }
  return found.size;
}

/** Counts matches below the ignore file's own folder, or undefined if it is outside the workspace. */
async function countPatternMatches(line: string, document: vscode.TextDocument): Promise<number | undefined> {
  if (!vscode.workspace.getWorkspaceFolder(document.uri)) { return undefined; }
  const base = vscode.Uri.joinPath(document.uri, '..');
  const key = `${base.toString()}\n${line}`;
  const cached = countCache.get(key);
  if (cached !== undefined) { return cached; }
  const count = await resolvePatternMatches(line, base, 1000);
  countCache.set(key, count);
  return count;
}

function makeDecoration(lineRange: vscode.Range, label: string): vscode.DecorationOptions {
  return { range: lineRange, renderOptions: { after: { contentText: label } } };
}

export async function updateGitignoreDecorations(
  editor: vscode.TextEditor,
  decoration: vscode.TextEditorDecorationType
): Promise<void> {
  const document = editor.document;
  if (document.languageId !== 'ignore' || !vscode.workspace.getWorkspaceFolder(document.uri)) { return; }

  const patternLines: { index: number; text: string; range: vscode.Range }[] = [];
  for (let i = 0; i < document.lineCount; i++) {
    const line = document.lineAt(i);
    const text = line.text.trim();
    if (!text || text.startsWith('#')) { continue; }
    patternLines.push({ index: i, text, range: line.range });
  }

  // Build a stable decorations array; mutate labels in-place to avoid full redraws.
  const decorations = patternLines.map(l => makeDecoration(l.range, '⟵ counting…'));
  editor.setDecorations(decoration, decorations);

  await Promise.all(patternLines.map(async ({ index, text }, i) => {
    const count = await countPatternMatches(text, document) ?? 0;
    const label = count === 0 ? '⟵ ⚠ no matches' : `⟵ ${count === 1000 ? '1000+' : count} file${count === 1 ? '' : 's'}`;
    decorations[i] = makeDecoration(patternLines[i].range, label);
    editor.setDecorations(decoration, decorations);
  }));
}

export async function createGitignoreHover(document: vscode.TextDocument, position: vscode.Position): Promise<vscode.Hover | null> {
  const lineText = document.lineAt(position.line).text.trim();
  if (!lineText || lineText.startsWith('#')) { return null; }

  const description = describeGitignorePattern(lineText);
  if (!description) { return null; }

  const matchCount = await countPatternMatches(lineText, document);
  const countText = matchCount === 0
    ? 'No matching files found.'
    : `${matchCount === 1000 ? '1000+' : matchCount} file${matchCount === 1 ? '' : 's'} match this pattern.`;

  const contents = new vscode.MarkdownString();
  contents.appendMarkdown(`**Pattern:** \`${lineText}\``);
  contents.appendMarkdown(`\n\n${description}`);
  if (matchCount !== undefined) { contents.appendMarkdown(`\n\n**Match count:** ${countText}`); }
  contents.isTrusted = false;

  return new vscode.Hover(contents, document.lineAt(position.line).range);
}
