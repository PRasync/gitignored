import * as path from 'path';
import * as vscode from 'vscode';
import { Repository } from './git';
import { auditRepository, findDuplicateRules, HealthReport, RuleLocation, ruleForPath, stopTracking } from './healthAudit';
import { describeGitError, fileUri, GITIGNORE_FILES, isAbort, isGitignore, repositoryAt } from './workspaceGit';

interface Action extends vscode.QuickPickItem { run(): Promise<unknown> }
interface Finding extends vscode.QuickPickItem { actions?: Action[] }

const PAGE = 100;

export function registerHealthCheck(context: vscode.ExtensionContext): void {
  context.subscriptions.push(vscode.commands.registerCommand('gitignored.checkHealth', checkHealth));
  registerDuplicateHints(context);
}

async function pickFolder(): Promise<vscode.Uri | undefined> {
  const active = vscode.window.activeTextEditor?.document;
  if (isGitignore(active)) {
    return vscode.workspace.getWorkspaceFolder(active.uri)?.uri ?? vscode.Uri.joinPath(active.uri, '..');
  }
  const folders = vscode.workspace.workspaceFolders ?? [];
  if (folders.length > 1) { return (await vscode.window.showWorkspaceFolderPick())?.uri; }
  if (folders.length === 0) { vscode.window.showInformationMessage('Open a folder to check its .gitignore.'); }
  return folders[0]?.uri;
}

async function checkHealth(): Promise<void> {
  const folder = await pickFolder();
  if (!folder) { return; }

  // After each fix the check runs again, until the user closes the list.
  for (;;) {
    const finding = await showFindings(folder);
    if (!finding?.actions) { return; }
    const title = finding.label.replace(/^\$\(.+?\) /, ''); // titles don't render icons
    const action = await vscode.window.showQuickPick(finding.actions, { title, placeHolder: finding.detail });
    if (!action) { continue; }
    try {
      if (await action.run() === 'close') { return; }
    } catch (err) {
      vscode.window.showErrorMessage(`.gitignored: ${describeGitError(err)}`);
      return;
    }
  }
}

function showFindings(folder: vscode.Uri): Promise<Finding | undefined> {
  return new Promise(resolve => {
    const abort = new AbortController();
    const pick = vscode.window.createQuickPick<Finding>();
    pick.title = '.gitignore Health';
    pick.placeholder = 'Checking…';
    pick.busy = true;
    pick.matchOnDescription = true;
    pick.onDidAccept(() => {
      const [selected] = pick.selectedItems;
      if (!selected?.actions) { return; }
      resolve(selected);
      pick.hide();
    });
    pick.onDidHide(() => {
      abort.abort();
      pick.dispose();
      resolve(undefined);
    });
    pick.show();

    (async () => {
      const repo = await repositoryAt(folder);
      const report = await auditRepository(repo, abort.signal);
      const items = toItems(repo, report);
      const count = items.filter(i => i.actions).length;
      pick.items = count > 0 ? items : [{ label: '$(pass) No problems found', alwaysShow: true }];
      pick.placeholder = count > 0 ? 'Select an item to fix it' : 'Your .gitignore looks healthy';
      pick.busy = false;
    })().catch(err => {
      if (isAbort(err)) { return; }
      pick.hide();
      vscode.window.showErrorMessage(`.gitignored: ${describeGitError(err)}`);
    });
  });
}

function toItems(repo: Repository, report: HealthReport): Finding[] {
  const openFile = (file: string): Action => ({
    label: '$(go-to-file) Open file',
    run: async () => { await vscode.commands.executeCommand('vscode.open', fileUri(repo, file)); return 'close'; }
  });
  const goToRule = ({ file, line }: RuleLocation): Action => ({
    label: '$(go-to-file) Go to rule',
    run: async () => {
      await vscode.window.showTextDocument(fileUri(repo, file), { selection: new vscode.Range(line, 0, line, 0) });
      return 'close';
    }
  });
  const untrackDetail = 'Keeps your local file. Your next commit removes it from Git.';

  const section = <T>(title: string, entries: T[], toFinding: (entry: T) => Finding): Finding[] => {
    if (entries.length === 0) { return []; }
    const items: Finding[] = [{ label: `${title} (${entries.length.toLocaleString()})`, kind: vscode.QuickPickItemKind.Separator }];
    items.push(...entries.slice(0, PAGE).map(toFinding));
    if (entries.length > PAGE) { items.push({ label: `…and ${(entries.length - PAGE).toLocaleString()} more` }); }
    return items;
  };

  return [
    ...section('May hold secrets, and Git tracks them', report.trackedSecrets, file => ({
      label: `$(error) ${file}`,
      detail: 'Already in Git. If it holds real secrets, change them: old commits keep a copy.',
      actions: [
        {
          label: '$(eye-closed) Ignore and stop tracking', detail: untrackDetail,
          run: async () => { await addRule(repo, file); await stopTracking(repo, file); }
        },
        openFile(file)
      ]
    })),
    ...section('May hold secrets, and not ignored', report.exposedSecrets, file => ({
      label: `$(warning) ${file}`,
      detail: 'Git would add this file.',
      actions: [
        { label: '$(eye-closed) Add to .gitignore', description: ruleForPath(file.slice(repo.prefix.length)), run: () => addRule(repo, file) },
        openFile(file)
      ]
    })),
    ...section('Ignored, but Git still tracks them', report.trackedIgnored, file => ({
      label: `$(warning) ${file}`,
      detail: 'The rule has no effect until Git stops tracking this file.',
      actions: [
        { label: '$(remove) Stop tracking', detail: untrackDetail, run: () => stopTracking(repo, file) },
        openFile(file)
      ]
    })),
    ...section('Repeated rules', report.duplicates, rule => ({
      label: `$(info) ${rule.pattern}`,
      description: `${rule.file}:${rule.line + 1}`,
      detail: `Same as line ${rule.firstLine + 1}.`,
      actions: [{ label: '$(trash) Remove this line', run: () => removeRule(repo, rule) }, goToRule(rule)]
    })),
    ...section('Rules with no effect right now', report.unused, rule => ({
      label: `$(info) ${rule.pattern}`,
      description: `${rule.file}:${rule.line + 1}`,
      detail: 'No match yet, or already covered. Often fine to keep.',
      actions: [goToRule(rule)]
    }))
  ];
}

/** Applies an undoable edit. Saves it, unless the user has unsaved changes of their own there. */
async function editFile(uri: vscode.Uri, change: (document: vscode.TextDocument, edit: vscode.WorkspaceEdit) => void): Promise<void> {
  const document = await vscode.workspace.openTextDocument(uri);
  const hadChanges = document.isDirty;
  const edit = new vscode.WorkspaceEdit();
  change(document, edit);
  if (!await vscode.workspace.applyEdit(edit)) { throw new Error(`Could not edit ${path.basename(uri.fsPath)}.`); }
  if (hadChanges) {
    await vscode.window.showTextDocument(document);
    throw new Error('Rule updated, but .gitignore had unsaved changes. Save it, then check again.');
  }
  if (!await document.save()) { throw new Error('Could not save .gitignore.'); }
}

async function addRule(repo: Repository, file: string): Promise<void> {
  const uri = fileUri(repo, `${repo.prefix}.gitignore`);
  try {
    await vscode.workspace.fs.stat(uri);
  } catch {
    await vscode.workspace.fs.writeFile(uri, new Uint8Array());
  }
  await editFile(uri, (document, edit) => {
    const end = document.lineAt(document.lineCount - 1).range.end;
    edit.insert(uri, end, `${end.character > 0 ? '\n' : ''}${ruleForPath(file.slice(repo.prefix.length))}\n`);
  });
}

async function removeRule(repo: Repository, { file, line, pattern }: RuleLocation): Promise<void> {
  const uri = fileUri(repo, file);
  await editFile(uri, (document, edit) => {
    if (line >= document.lineCount || document.lineAt(line).text.trim() !== pattern) {
      throw new Error('.gitignore changed since the check. Check again.');
    }
    edit.delete(uri, lineRange(document, line));
  });
}

function lineRange(document: vscode.TextDocument, line: number): vscode.Range {
  const { range, rangeIncludingLineBreak } = document.lineAt(line);
  // The last line has no line break of its own, so take the one before it.
  return line > 0 && line === document.lineCount - 1
    ? new vscode.Range(document.lineAt(line - 1).range.end, range.end)
    : rangeIncludingLineBreak;
}

/** Fades repeated rules while a .gitignore is open, with a quick fix. */
function registerDuplicateHints(context: vscode.ExtensionContext): void {
  const hints = vscode.languages.createDiagnosticCollection('.gitignored');
  const refresh = (document: vscode.TextDocument) => {
    if (!isGitignore(document)) { return; }
    hints.set(document.uri, findDuplicateRules(document.getText()).map(({ line, firstLine }) => {
      const hint = new vscode.Diagnostic(document.lineAt(line).range, `Repeats line ${firstLine + 1}.`, vscode.DiagnosticSeverity.Hint);
      hint.source = '.gitignored';
      hint.tags = [vscode.DiagnosticTag.Unnecessary];
      return hint;
    }));
  };
  vscode.workspace.textDocuments.forEach(refresh);

  context.subscriptions.push(
    hints,
    vscode.workspace.onDidOpenTextDocument(refresh),
    vscode.workspace.onDidChangeTextDocument(event => refresh(event.document)),
    vscode.workspace.onDidCloseTextDocument(document => hints.delete(document.uri)),
    vscode.languages.registerCodeActionsProvider(GITIGNORE_FILES, {
      provideCodeActions: (document, _range, { diagnostics }) => diagnostics
        .filter(d => d.source === '.gitignored')
        .map(diagnostic => {
          const fix = new vscode.CodeAction('Remove repeated rule', vscode.CodeActionKind.QuickFix);
          fix.edit = new vscode.WorkspaceEdit();
          fix.edit.delete(document.uri, lineRange(document, diagnostic.range.start.line));
          fix.diagnostics = [diagnostic];
          fix.isPreferred = true;
          return fix;
        })
    }, { providedCodeActionKinds: [vscode.CodeActionKind.QuickFix] })
  );
}
