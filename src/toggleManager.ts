import * as vscode from 'vscode';
import { buildExcludeGlobs, parseGitignore } from './gitignoreParser';

const STORAGE_KEY = 'gitignoreToggle.excludedGlobs';

export function isHidden(): boolean {
  return vscode.workspace.getConfiguration('gitignoreToggle').get<boolean>('hidden', false);
}

/** Workspace-level entries only, so user and default excludes are never copied into the workspace. */
function readWorkspaceExcludes(filesConfig: vscode.WorkspaceConfiguration): Record<string, unknown> {
  return { ...(filesConfig.inspect<Record<string, unknown>>('exclude')?.workspaceValue ?? {}) };
}

async function writeWorkspaceExcludes(filesConfig: vscode.WorkspaceConfiguration, excludes: Record<string, unknown>): Promise<void> {
  const value = Object.keys(excludes).length > 0 ? excludes : undefined;
  await filesConfig.update('exclude', value, vscode.ConfigurationTarget.Workspace);
}

export async function reconcileExcludesOnStartup(context: vscode.ExtensionContext): Promise<void> {
  const stored: string[] = context.workspaceState.get(STORAGE_KEY, []);
  if (stored.length === 0) { return; }
  if (isHidden()) { return; }

  const filesConfig = vscode.workspace.getConfiguration('files');
  const current = readWorkspaceExcludes(filesConfig);

  let changed = false;
  for (const g of stored) {
    if (Object.prototype.hasOwnProperty.call(current, g)) {
      delete current[g];
      changed = true;
    }
  }

  if (changed) {
    try {
      await writeWorkspaceExcludes(filesConfig, current);
    } catch {
      vscode.window.showWarningMessage(
        'gitignore Toggle: could not clean up stale exclude entries from a previous session.'
      );
    }
  }

  await context.workspaceState.update(STORAGE_KEY, []);
}

export async function setHidden(hidden: boolean, context: vscode.ExtensionContext): Promise<void> {
  const folders = vscode.workspace.workspaceFolders;
  if (!folders) {
    vscode.window.showWarningMessage('gitignore Toggle requires an open workspace folder.');
    return;
  }

  const filesConfig = vscode.workspace.getConfiguration('files');
  const current = readWorkspaceExcludes(filesConfig);

  const prev: string[] = context.workspaceState.get(STORAGE_KEY, []);
  for (const g of prev) { delete current[g]; }

  const next = new Set<string>();
  if (hidden) {
    const keepVisible = vscode.workspace.getConfiguration('gitignoreToggle').get<string[]>('keepVisible', []);
    const ignored = folders.flatMap(folder => parseGitignore(folder.uri.fsPath));
    for (const g of buildExcludeGlobs(ignored, keepVisible)) {
      // The user already has this entry: leave it alone and don't claim it as ours.
      if (Object.prototype.hasOwnProperty.call(current, g)) { continue; }
      current[g] = true;
      next.add(g);
    }
  }

  await context.workspaceState.update(STORAGE_KEY, [...next]);

  try {
    await writeWorkspaceExcludes(filesConfig, current);
    await vscode.workspace.getConfiguration('gitignoreToggle')
      .update('hidden', hidden, vscode.ConfigurationTarget.Workspace);
    await vscode.commands.executeCommand('setContext', 'gitignoreToggle.hidden', hidden);
  } catch (err) {
    await context.workspaceState.update(STORAGE_KEY, prev);
    vscode.window.showErrorMessage(
      `gitignore Toggle: failed to update settings — ${err instanceof Error ? err.message : err}`
    );
  }
}
