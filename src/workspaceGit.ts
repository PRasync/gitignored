import * as path from 'path';
import * as vscode from 'vscode';
import { openRepository, Repository } from './git';

export const GITIGNORE_FILES: vscode.DocumentFilter = { scheme: 'file', pattern: '**/.gitignore' };

export function isGitignore(document: vscode.TextDocument | undefined): document is vscode.TextDocument {
  return document?.uri.scheme === 'file' && path.basename(document.uri.fsPath) === '.gitignore';
}

/** Uses the Git that VS Code found, so a custom `git.path` works here too. */
async function gitPath(): Promise<string> {
  try {
    const extension = vscode.extensions.getExtension('vscode.git');
    const exports = extension?.isActive ? extension.exports : await extension?.activate();
    return exports?.getAPI(1).git.path ?? 'git';
  } catch {
    return 'git'; // the built-in Git extension is turned off
  }
}

export async function repositoryAt(folder: vscode.Uri): Promise<Repository> {
  return openRepository(await gitPath(), folder.fsPath);
}

export function fileUri(repo: Repository, file: string): vscode.Uri {
  return vscode.Uri.file(path.join(repo.root, file));
}

export function isAbort(err: unknown): boolean {
  return err instanceof Error && err.name === 'AbortError';
}

export function describeGitError(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err);
  if (/not a git repository/i.test(message)) { return 'This folder is not a Git repository.'; }
  if (/ENOENT/.test(message)) { return 'Git was not found. Install Git or set "git.path".'; }
  return message;
}

export const plural = (count: number, noun: string) => `${count.toLocaleString()} ${noun}${count === 1 ? '' : 's'}`;
