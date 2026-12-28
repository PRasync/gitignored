import * as vscode from 'vscode';
import { isHidden, setHidden, removeLegacyWorkspaceSettings } from './toggleManager';
import { updateGitignoreDecorations, createGitignoreHover, countCache } from './patternDecorator';

export function activate(context: vscode.ExtensionContext) {
  // --- Decorations & hover ---
  const gitignoreLineDecoration = vscode.window.createTextEditorDecorationType({
    after: { color: new vscode.ThemeColor('editorCodeLens.foreground'), fontStyle: 'italic', margin: '0 0 0 3em' },
    isWholeLine: true,
  });
  context.subscriptions.push(
    gitignoreLineDecoration,
    vscode.languages.registerHoverProvider({ language: 'ignore', scheme: 'file' }, {
      provideHover: (document, position) => createGitignoreHover(document, position)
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
      statusBar.backgroundColor = new vscode.ThemeColor('statusBarItem.warningBackground');
    } else {
      statusBar.text            = '$(eye) .gitignore: visible';
      statusBar.tooltip         = 'gitignored files are visible — click to hide';
      statusBar.backgroundColor = undefined;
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

  // --- Decoration scheduling ---
  const scheduleUpdate = (() => {
    let timeout: ReturnType<typeof setTimeout> | undefined;
    return (editor: vscode.TextEditor | undefined) => {
      if (!editor || editor.document.languageId !== 'ignore') { return; }
      if (timeout) { clearTimeout(timeout); }
      timeout = setTimeout(() => updateGitignoreDecorations(editor, gitignoreLineDecoration), 250);
    };
  })();

  if (vscode.window.activeTextEditor) { scheduleUpdate(vscode.window.activeTextEditor); }

  context.subscriptions.push(
    vscode.window.onDidChangeActiveTextEditor(editor => scheduleUpdate(editor)),
    vscode.workspace.onDidChangeTextDocument(event => {
      if (vscode.window.activeTextEditor?.document === event.document) {
        countCache.clear();
        scheduleUpdate(vscode.window.activeTextEditor);
      }
    })
  );

  // --- .gitignore watcher ---
  const watcher = vscode.workspace.createFileSystemWatcher('**/.gitignore');
  const clearCounts = () => countCache.clear();
  watcher.onDidChange(clearCounts);
  watcher.onDidCreate(clearCounts);
  watcher.onDidDelete(clearCounts);
  context.subscriptions.push(watcher);
}

export function deactivate() {}
