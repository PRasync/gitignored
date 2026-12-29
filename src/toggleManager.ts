import * as vscode from 'vscode';
import { keepVisibleToExceptions } from './gitignoreParser';

/** globalState: `!` exceptions we added to the user's files.exclude. */
const EXCEPTIONS_KEY = 'gitignoreToggle.exceptions';
/** workspaceState: globs that versions up to 1.1.0 injected into workspace settings. */
const LEGACY_GLOBS_KEY = 'gitignoreToggle.excludedGlobs';

type Excludes = Record<string, unknown>;

export function isHidden(): boolean {
  return vscode.workspace.getConfiguration('explorer').get<boolean>('excludeGitIgnore', false);
}

async function writeExcludes(excludes: Excludes, target: vscode.ConfigurationTarget): Promise<void> {
  const value = Object.keys(excludes).length > 0 ? excludes : undefined;
  await vscode.workspace.getConfiguration('files').update('exclude', value, target);
}

async function applyExceptions(hidden: boolean, context: vscode.ExtensionContext): Promise<void> {
  const prev = context.globalState.get<string[]>(EXCEPTIONS_KEY, []);
  const keepVisible = vscode.workspace.getConfiguration('gitignoreToggle').get<string[]>('keepVisible', []);
  const wanted = hidden ? keepVisibleToExceptions(keepVisible) : [];
  if (prev.length === 0 && wanted.length === 0) { return; }

  // User-level entries only, so default and workspace excludes are never copied.
  const excludes: Excludes = { ...vscode.workspace.getConfiguration('files').inspect<Excludes>('exclude')?.globalValue };
  for (const key of prev) { delete excludes[key]; }
  // Entries the user already has are left alone and not claimed as ours.
  const added = wanted.filter(key => !Object.prototype.hasOwnProperty.call(excludes, key));
  for (const key of added) { excludes[key] = true; }

  await writeExcludes(excludes, vscode.ConfigurationTarget.Global);
  await context.globalState.update(EXCEPTIONS_KEY, added);
}

export async function setHidden(hidden: boolean, context: vscode.ExtensionContext): Promise<void> {
  try {
    await applyExceptions(hidden, context);
    await vscode.workspace.getConfiguration('explorer')
      .update('excludeGitIgnore', hidden, vscode.ConfigurationTarget.Global);
  } catch (err) {
    vscode.window.showErrorMessage(
      `.gitignored: failed to update settings — ${err instanceof Error ? err.message : err}`
    );
    return;
  }

  if (isHidden() !== hidden) {
    vscode.window.showWarningMessage(
      '.gitignored: this project sets "explorer.excludeGitIgnore" in its own settings, which overrides the toggle.'
    );
  }
}

/** Removes what versions up to 1.1.0 wrote to workspace settings. Returns true if files were hidden there. */
export async function removeLegacyWorkspaceSettings(context: vscode.ExtensionContext): Promise<boolean> {
  const globs = context.workspaceState.get<string[]>(LEGACY_GLOBS_KEY, []);
  const config = vscode.workspace.getConfiguration('gitignoreToggle');
  const legacyHidden = config.inspect<boolean>('hidden')?.workspaceValue;
  if (globs.length === 0 && legacyHidden === undefined) { return false; }

  try {
    const excludes: Excludes = { ...vscode.workspace.getConfiguration('files').inspect<Excludes>('exclude')?.workspaceValue };
    const stale = globs.filter(g => Object.prototype.hasOwnProperty.call(excludes, g));
    if (stale.length > 0) {
      for (const g of stale) { delete excludes[g]; }
      await writeExcludes(excludes, vscode.ConfigurationTarget.Workspace);
    }
    if (legacyHidden !== undefined) {
      await config.update('hidden', undefined, vscode.ConfigurationTarget.Workspace);
    }
    await context.workspaceState.update(LEGACY_GLOBS_KEY, undefined);
  } catch {
    vscode.window.showWarningMessage('.gitignored: could not remove old entries from the workspace settings.');
    return false;
  }
  return legacyHidden === true;
}
