import * as vscode from 'vscode';
import { Repository } from './git';
import { Baseline, computeImpact, Impact, loadBaseline } from './impact';
import { describeGitError, fileUri, GITIGNORE_FILES, isAbort, isGitignore, plural, repositoryAt } from './workspaceGit';

const DEBOUNCE_MS = 400;
const BASELINE_TTL_MS = 30_000;
const PAGE = 200;

interface Session {
  edited?: boolean;
  abort?: AbortController;
  timer?: NodeJS.Timeout;
  run?: number;
  loading?: Promise<NonNullable<Session['base']>>;
  base?: { repo: Repository; baseline: Baseline; loadedAt: number };
  impact?: Impact;
  error?: string;
}

export function summarize({ ignored, stillTracked, revealed }: Impact): string {
  const parts: string[] = [];
  if (ignored.length) { parts.push(`${plural(ignored.length, 'file')} will be ignored`); }
  if (revealed.length) { parts.push(`${plural(revealed.length, 'file')} no longer ignored`); }
  if (stillTracked.length) { parts.push(`${plural(stillTracked.length, 'tracked file')} will stay in Git`); }
  return parts.join(' · ') || 'No files affected';
}

/** With delayed auto save a file is never unsaved for long, so changes count from when it was opened. */
function comparesFromOpen(document: vscode.TextDocument): boolean {
  return vscode.workspace.getConfiguration('files', document).get('autoSave') === 'afterDelay';
}

/** Shows, above an edited .gitignore, what saving it would change. */
export class ImpactPreview implements vscode.CodeLensProvider, vscode.Disposable {
  private readonly sessions = new Map<string, Session>();
  private readonly changed = new vscode.EventEmitter<void>();
  private readonly subscriptions: vscode.Disposable[];
  readonly onDidChangeCodeLenses = this.changed.event;

  constructor() {
    this.subscriptions = [
      this.changed,
      vscode.languages.registerCodeLensProvider(GITIGNORE_FILES, this),
      vscode.commands.registerCommand('gitignored.previewImpact', () => this.show()),
      vscode.workspace.onDidChangeTextDocument(({ document }) => { if (isGitignore(document)) { this.schedule(document); } }),
      vscode.workspace.onDidSaveTextDocument(document => {
        if (isGitignore(document) && !comparesFromOpen(document)) { this.reset(document); }
      }),
      vscode.workspace.onDidOpenTextDocument(document => this.prepare(document)),
      vscode.workspace.onDidCloseTextDocument(document => this.reset(document))
    ];
    vscode.workspace.textDocuments.forEach(document => this.prepare(document));
  }

  dispose(): void {
    for (const session of this.sessions.values()) { this.cancel(session); }
    this.subscriptions.forEach(s => s.dispose());
  }

  // The row is always there, so text never jumps when a preview appears.
  provideCodeLenses(document: vscode.TextDocument): vscode.CodeLens[] {
    const top = new vscode.Range(0, 0, 0, 0);
    const session = this.sessions.get(document.uri.toString());
    let title = '$(eye) No changes to preview';
    if (session?.edited) {
      const when = comparesFromOpen(document) ? 'Since opened' : 'On save';
      title = session.impact ? `$(eye) ${when}: ${summarize(session.impact)}`
        : session.error ? `$(warning) ${session.error}`
          : '$(eye) Checking impact…';
    }
    return [
      new vscode.CodeLens(top, { title, command: 'gitignored.previewImpact', tooltip: 'See which files your changes affect' }),
      new vscode.CodeLens(top, { title: '$(checklist) Check health', command: 'gitignored.checkHealth' })
    ];
  }

  private cancel(session: Session): void {
    clearTimeout(session.timer);
    session.abort?.abort();
  }

  private reset(document: vscode.TextDocument): void {
    const key = document.uri.toString();
    const session = this.sessions.get(key);
    if (!session) { return; }
    this.cancel(session);
    this.sessions.delete(key);
    this.changed.fire();
  }

  /** Records the starting point before the first edit can be auto saved. */
  private prepare(document: vscode.TextDocument): void {
    if (!isGitignore(document)) { return; }
    if (document.isDirty) { this.schedule(document); return; }
    if (!comparesFromOpen(document)) { return; }
    const session: Session = { abort: new AbortController() };
    this.sessions.set(document.uri.toString(), session);
    this.loadBase(document, session, session.abort!.signal).catch(() => { /* reported on the first edit */ });
  }

  private schedule(document: vscode.TextDocument): void {
    if (!document.isDirty && !comparesFromOpen(document)) { this.reset(document); return; }
    const key = document.uri.toString();
    const session = this.sessions.get(key) ?? {};
    this.sessions.set(key, session);
    session.edited = true;
    clearTimeout(session.timer);
    // The previous result stays on screen until the new one is ready.
    session.timer = setTimeout(() => this.compute(document, session), DEBOUNCE_MS);
  }

  private async loadBase(document: vscode.TextDocument, session: Session, signal: AbortSignal): Promise<NonNullable<Session['base']>> {
    const fresh = session.base && (comparesFromOpen(document) || Date.now() - session.base.loadedAt < BASELINE_TTL_MS);
    if (session.base && fresh) { return session.base; }
    session.loading ??= (async () => {
      const repo = await repositoryAt(vscode.Uri.joinPath(document.uri, '..'));
      return session.base = { repo, baseline: await loadBaseline(repo, signal), loadedAt: Date.now() };
    })().finally(() => { session.loading = undefined; });
    return session.loading;
  }

  private async compute(document: vscode.TextDocument, session: Session): Promise<void> {
    clearTimeout(session.timer);
    // A baseline that is still loading is shared, not restarted.
    if (!session.loading) { session.abort?.abort(); }
    const abort = session.loading && session.abort ? session.abort : new AbortController();
    session.abort = abort;
    const run = session.run = (session.run ?? 0) + 1;
    const current = () => !abort.signal.aborted && session.run === run;
    try {
      const { repo, baseline } = await this.loadBase(document, session, abort.signal);
      if (!current()) { return; }
      const impact = await computeImpact(repo, baseline, `${repo.prefix}.gitignore`, document.getText(), abort.signal);
      if (!current()) { return; }
      session.impact = impact;
      session.error = undefined;
    } catch (err) {
      if (!current() || isAbort(err)) { return; }
      session.impact = undefined;
      session.error = describeGitError(err);
    }
    this.changed.fire();
  }

  private async show(): Promise<void> {
    const document = vscode.window.activeTextEditor?.document;
    if (!isGitignore(document)) {
      vscode.window.showInformationMessage('Open a .gitignore file to preview its changes.');
      return;
    }
    const session = this.sessions.get(document.uri.toString());
    if (!session?.edited) {
      vscode.window.showInformationMessage('Edit this .gitignore, then preview the impact.');
      return;
    }
    await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Window, title: 'Checking .gitignore impact' },
      () => this.compute(document, session)
    );
    if (session.error) { vscode.window.showErrorMessage(`.gitignored: ${session.error}`); }
    if (!session.impact || !session.base) { return; }

    const { impact, base: { repo } } = session;
    type Item = vscode.QuickPickItem & { file?: string };
    const section = (title: string, icon: string, files: string[]): Item[] => files.length === 0 ? [] : [
      { label: `${title} (${files.length.toLocaleString()})`, kind: vscode.QuickPickItemKind.Separator },
      ...files.slice(0, PAGE).map(file => ({ label: `$(${icon}) ${file}`, file })),
      ...(files.length > PAGE ? [{ label: `…and ${(files.length - PAGE).toLocaleString()} more` }] : [])
    ];
    const items = [
      ...section('Will be ignored', 'eye-closed', impact.ignored),
      ...section('Matched, but Git still tracks them', 'warning', impact.stillTracked),
      ...section('No longer ignored', 'eye', impact.revealed)
    ];
    const picked = await vscode.window.showQuickPick(
      items.length > 0 ? items : [{ label: '$(pass) No files affected' }] as Item[],
      { title: 'Impact of Your Changes', placeHolder: summarize(impact) }
    );
    if (picked?.file) { await vscode.commands.executeCommand('vscode.open', fileUri(repo, picked.file)); }
  }
}
