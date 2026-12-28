import * as assert from 'node:assert/strict';
import Module = require('node:module');
import { beforeEach, test } from 'node:test';
import type { ExtensionContext } from 'vscode';

let user: Record<string, unknown>;
let workspace: Record<string, unknown>;
let state: Record<string, unknown>;
let warnings: string[];

// Minimal stand-in for the settings parts of the VS Code API.
const vscodeStub = {
  ConfigurationTarget: { Global: 1, Workspace: 2 },
  window: { showWarningMessage(message: string) { warnings.push(message); }, showErrorMessage(message: string) { throw new Error(message); } },
  workspace: {
    getConfiguration: (section: string) => ({
      get(name: string, fallback?: unknown) {
        const key = `${section}.${name}`;
        const [u, w] = [user[key], workspace[key]];
        if (name === 'exclude') { return { ...(u as object), ...(w as object) }; }
        return w ?? u ?? fallback;
      },
      inspect: (name: string) => ({ globalValue: user[`${section}.${name}`], workspaceValue: workspace[`${section}.${name}`] }),
      async update(name: string, value: unknown, target: number) {
        const settings = target === 1 ? user : workspace;
        if (value === undefined) { delete settings[`${section}.${name}`]; } else { settings[`${section}.${name}`] = value; }
      }
    })
  }
};

const loader = Module as unknown as { _load(request: string, ...rest: unknown[]): unknown };
const originalLoad = loader._load;
loader._load = function (request, ...rest) {
  return request === 'vscode' ? vscodeStub : originalLoad.call(this, request, ...rest);
};
const { isHidden, setHidden, removeLegacyWorkspaceSettings } = require('../toggleManager') as typeof import('../toggleManager');

const memento = {
  get: (key: string, fallback: unknown) => state[key] ?? fallback,
  async update(key: string, value: unknown) { state[key] = value; }
};
const context = { workspaceState: memento, globalState: memento } as unknown as ExtensionContext;

beforeEach(() => {
  user = { 'files.exclude': { '**/mine': true } };
  workspace = {};
  state = {};
  warnings = [];
});

test('toggling never touches workspace settings', async () => {
  user['gitignoreToggle.keepVisible'] = ['.env'];
  await setHidden(true, context);
  assert.equal(isHidden(), true);
  assert.deepEqual(user['files.exclude'], { '**/mine': true, '!**/.env': true });
  await setHidden(false, context);
  assert.equal(isHidden(), false);
  assert.deepEqual(user['files.exclude'], { '**/mine': true });
  assert.deepEqual(workspace, {});
});

test("workspace excludes are not copied into the user's settings", async () => {
  workspace['files.exclude'] = { team: true };
  user['gitignoreToggle.keepVisible'] = ['.env'];
  await setHidden(true, context);
  assert.deepEqual(user['files.exclude'], { '**/mine': true, '!**/.env': true });
  assert.deepEqual(workspace, { 'files.exclude': { team: true } });
});

test("the user's own exceptions survive a hide and show", async () => {
  const own = { '!**/.env': true };
  user['files.exclude'] = { ...own };
  user['gitignoreToggle.keepVisible'] = ['.env'];
  await setHidden(true, context);
  await setHidden(false, context);
  assert.deepEqual(user['files.exclude'], own);
});

test('changing keepVisible while hidden replaces the exceptions', async () => {
  user['gitignoreToggle.keepVisible'] = ['.env'];
  await setHidden(true, context);
  user['gitignoreToggle.keepVisible'] = ['local.json'];
  await setHidden(true, context);
  assert.deepEqual(user['files.exclude'], { '**/mine': true, '!**/local.json': true });
});

test('warns when the project overrides the toggle', async () => {
  workspace['explorer.excludeGitIgnore'] = false;
  await setHidden(true, context);
  assert.equal(warnings.length, 1);
});

test('upgrade removes only our old workspace entries', async () => {
  workspace = { 'files.exclude': { '**/dist': true, team: true }, 'gitignoreToggle.hidden': true };
  state['gitignoreToggle.excludedGlobs'] = ['**/dist'];
  assert.equal(await removeLegacyWorkspaceSettings(context), true);
  assert.deepEqual(workspace, { 'files.exclude': { team: true } });
  assert.equal(await removeLegacyWorkspaceSettings(context), false);
});

test('upgrade does nothing in a project the extension never touched', async () => {
  workspace = { 'files.exclude': { team: true } };
  assert.equal(await removeLegacyWorkspaceSettings(context), false);
  assert.deepEqual(workspace, { 'files.exclude': { team: true } });
});
