import * as vscode from 'vscode';
import { isHidden, setHidden, removeLegacyWorkspaceSettings } from './toggleManager';
import { updateGitignoreDecorations, createGitignoreHover, clearCounts } from './patternDecorator';
import { registerHealthCheck } from './healthCheck';
import { ImpactPreview } from './impactPreview';

export function activate(context: vscode.ExtensionContext) {
  // --- Decorations & hover ---
  const gitignoreLineDecoration = vscode.window.createTextEditorDecorationType({
    after: { color: new vscode.ThemeColor('editorCodeLens.foreground'), fontStyle: 'italic', margin: '0 0 0 3em' },
    isWholeLine: true,
  });
  context.subscriptions.push(
    gitignoreLineDecoration,
    vscode.languages.registerHoverProvider({ language: 'ignore', scheme: 'file' }, {
      provideHover: createGitignoreHover
    })
  );

  // --- Status bar ---
  const statusBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 100);
  statusBar.command = 'gitignoreToggle.toggle';
  context.subscriptions.push(statusBar);

  function refreshState() {
    const hidden = isHidden();
    vscode.commands.executeCommand('setContext', 'gitignoreToggle.hidden', hidden);
    if (hidden) {
      statusBar.text            = '$(eye-closed) .gitignore: hidden';
      statusBar.tooltip         = 'gitignored files are hidden — click to show';
    } else {
      statusBar.text            = '$(eye) .gitignore: visible';
      statusBar.tooltip         = 'gitignored files are visible — click to hide';
    }
  }

  refreshState();
  statusBar.show();

  // --- Commands ---
  context.subscriptions.push(
    vscode.commands.registerCommand('gitignoreToggle.hide', () => setHidden(true, context)),
    vscode.commands.registerCommand('gitignoreToggle.show', () => setHidden(false, context)),
    vscode.commands.registerCommand('gitignoreToggle.toggle', () => setHidden(!isHidden(), context)),
    // Also fires when another window or the settings editor changes the value.
    vscode.workspace.onDidChangeConfiguration(event => {
      if (event.affectsConfiguration('explorer.excludeGitIgnore')) { refreshState(); }
      if (event.affectsConfiguration('gitignoreToggle.keepVisible') && isHidden()) { setHidden(true, context); }
    })
  );

  removeLegacyWorkspaceSettings(context).then(async wasHidden => {
    if (!wasHidden || isHidden()) { return; }
    const hide = 'Hide in all projects';
    const choice = await vscode.window.showInformationMessage(
      '.gitignored now uses your personal settings, so it no longer edits project files. The toggle applies to all projects.',
      hide
    );
    if (choice === hide) { await setHidden(true, context); }
  });

  registerHealthCheck(context);
  context.subscriptions.push(new ImpactPreview());

  // --- Decoration scheduling ---
  let pending: NodeJS.Timeout | undefined;
  let running: vscode.CancellationTokenSource | undefined;
  const stop = () => {
    clearTimeout(pending);
    running?.cancel();
    running?.dispose();
    running = undefined;
  };
  const scheduleUpdate = (editor = vscode.window.activeTextEditor) => {
    stop();
    if (editor?.document.languageId !== 'ignore') { return; }
    pending = setTimeout(() => {
      running = new vscode.CancellationTokenSource();
      updateGitignoreDecorations(editor, gitignoreLineDecoration, running.token)
        .catch(err => console.error('.gitignored: could not count matches', err));
    }, 250);
  };
  const filesChanged = () => { clearCounts(); scheduleUpdate(); };
  scheduleUpdate();

  context.subscriptions.push(
    { dispose: stop },
    vscode.window.onDidChangeActiveTextEditor(scheduleUpdate),
    vscode.workspace.onDidChangeTextDocument(event => {
      if (vscode.window.activeTextEditor?.document === event.document) { scheduleUpdate(); }
    }),
    vscode.workspace.onDidCreateFiles(filesChanged),
    vscode.workspace.onDidDeleteFiles(filesChanged),
    vscode.workspace.onDidRenameFiles(filesChanged)
  );
}

export function deactivate() {}
