import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import Module = require('node:module');
import * as os from 'node:os';
import * as path from 'node:path';
import { beforeEach, test } from 'node:test';
import type { ExtensionContext } from 'vscode';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gitignored-'));
let user: Record<string, unknown>;
let workspace: Record<string, unknown>;
let state: Record<string, unknown>;

// Minimal stand-in for the settings parts of the VS Code API.
const vscodeStub = {
  ConfigurationTarget: { Workspace: 2 },
  window: { showWarningMessage() {}, showErrorMessage(message: string) { throw new Error(message); } },
  commands: { async executeCommand() {} },
  workspace: {
    workspaceFolders: [{ uri: { fsPath: root } }],
    getConfiguration: (section: string) => ({
      get(name: string, fallback?: unknown) {
        const key = `${section}.${name}`;
        const [u, w] = [user[key], workspace[key]];
        if (name === 'exclude') { return { ...(u as object), ...(w as object) }; }
        return w ?? u ?? fallback;
      },
      inspect: (name: string) => ({ globalValue: user[`${section}.${name}`], workspaceValue: workspace[`${section}.${name}`] }),
      async update(name: string, value: unknown) {
        if (value === undefined) { delete workspace[`${section}.${name}`]; } else { workspace[`${section}.${name}`] = value; }
      }
    })
  }
};

const loader = Module as unknown as { _load(request: string, ...rest: unknown[]): unknown };
const originalLoad = loader._load;
loader._load = function (request, ...rest) {
  return request === 'vscode' ? vscodeStub : originalLoad.call(this, request, ...rest);
};
const { setHidden, reconcileExcludesOnStartup } = require('../toggleManager') as typeof import('../toggleManager');

const context = {
  workspaceState: {
    get: (key: string, fallback: unknown) => state[key] ?? fallback,
    async update(key: string, value: unknown) { state[key] = value; }
  }
} as unknown as ExtensionContext;

beforeEach(() => {
  user = { 'files.exclude': { '**/.git': true, '**/mine': true } };
  workspace = {};
  state = {};
  fs.writeFileSync(path.join(root, '.gitignore'), 'dist/\n.env\n');
});

test('hiding does not copy user-level excludes, and showing cleans up fully', async () => {
  await setHidden(true, context);
  assert.deepEqual(workspace['files.exclude'], { '**/dist': true, '**/.env': true });
  await setHidden(false, context);
  assert.equal('files.exclude' in workspace, false);
});

test("the user's own workspace entries survive a hide and show", async () => {
  const own = { '**/dist': true, '**/.env': false, other: true };
  workspace['files.exclude'] = { ...own };
  await setHidden(true, context);
  assert.deepEqual(workspace['files.exclude'], own);
  await setHidden(false, context);
  assert.deepEqual(workspace['files.exclude'], own);
});

test('changing keepVisible while hidden updates the excludes', async () => {
  await setHidden(true, context);
  workspace['gitignoreToggle.keepVisible'] = ['.env'];
  await setHidden(true, context);
  assert.deepEqual(workspace['files.exclude'], { '**/dist': true, '!**/.env': true });
  await setHidden(false, context);
  assert.equal('files.exclude' in workspace, false);
});

test('startup removes stale entries without copying user-level excludes', async () => {
  workspace['files.exclude'] = { '**/dist': true, other: true };
  state['gitignoreToggle.excludedGlobs'] = ['**/dist'];
  await reconcileExcludesOnStartup(context);
  assert.deepEqual(workspace['files.exclude'], { other: true });
});
