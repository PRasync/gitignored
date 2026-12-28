# .gitignored

A minimal VS Code extension that adds a single button to the Explorer toolbar to show or hide files listed in your `.gitignore`.

![Toggle demo](resources/gitignored-toggle-demo.gif)

## Usage

| Control | Action |
|---|---|
| Explorer toolbar button | Toggle visibility |
| Status bar item (bottom-left) | Toggle visibility |
| Command Palette: `Toggle .gitignore'd Files` | Toggle visibility |

The state is saved in your user settings, so it applies to all projects. Your project's `.vscode/settings.json` is not used.

## How it works

The toggle switches VS Code's built-in `explorer.excludeGitIgnore` setting on or off in your **user settings**. VS Code then reads your `.gitignore` files itself.

Upgrading from 1.1.0 or older? The extension removes its old entries from `.vscode/settings.json` the first time you open each project.

The status bar shows the current state at a glance:

![Status bar demo](resources/gitignored-status-demo.gif)

- `$(eye) .gitignore: visible` — gitignored files are shown (default)
- `$(eye-closed) .gitignore: hidden` — gitignored files are excluded from the Explorer

### Keep some files visible

Some ignored files, like `.env`, are still useful day to day. List them in `gitignoreToggle.keepVisible`, using `.gitignore` syntax:

```json
"gitignoreToggle.keepVisible": [".env", ".env.*"]
```

They stay in the Explorer while everything else is hidden. This adds `!` exceptions to `files.exclude` in your user settings, and needs a recent VS Code version that supports them. Older versions keep these files hidden.

### Hover Tooltips

Hover over any line in your `.gitignore` file to see which files match that pattern:

![Hover tooltip demo](resources/gitignored-hover-tooltip-demo.gif)

- Plain-English explanations for each pattern
- Match counts showing how many files the pattern matches

### Check your .gitignore's health

Run **Check .gitignore Health** from the Command Palette, or click **Check health** at the top of a `.gitignore`. It lists:

- Files that may hold secrets, like `.env`, that Git tracks or would add
- Ignored files that Git still tracks
- Repeated rules
- Rules with no effect right now

Select an item to fix it. "Stop tracking" keeps your local file. Secrets are found by file name only, so this doesn't replace a secret scanner.

### Preview changes before you save

Edit a `.gitignore`, and the line at the top shows the impact:

> On save: 14 files will be ignored · 2 tracked files will stay in Git

Click it to see the files. Git does the matching, so the result is what you get after saving. With delayed auto save, it counts changes since you opened the file.

## Requirements

- An open workspace folder (single or multi-root)
- A `.gitignore` file at the root of the workspace folder
- Git, for the health check and impact preview

## Known Limitations

- The toggle applies to all projects, not one at a time
- If a project sets `explorer.excludeGitIgnore` in its own settings, that value wins over the toggle

### Why .gitignored?
 
- **One-click toggle** — a dedicated toolbar button right in the Explorer, no menu-diving needed.
- **Status bar feedback** — always know the current state at a glance.
- **Clean project files** — uses your user settings, so nothing shows up in Git. Your own `files.exclude` entries are never touched.
- **Auto-updates** — change your `.gitignore` while files are hidden, and the Explorer refreshes automatically.
- **Lightweight** — no dependencies, no configuration required, works out of the box.


## Comparison with Alternatives
 
There are several other approaches to managing gitignored file visibility in VS Code. Here's how `.gitignored` compares:

### VS Code Built-in Setting (`explorer.excludeGitIgnore`)
 
VS Code introduced the `explorer.excludeGitIgnore` setting in v1.68 (May 2022). It's a simple boolean toggle buried in settings — no toolbar button, no status bar, and no quick toggle from the command palette. Most of the extensions below (including `.gitignored`) exist because the built-in experience lacks convenient, one-click toggling.

### Extension-by-Extension Comparison
 
| Feature | **.gitignored** (this) | **Hide Gitignored** (npxms) | **Toggle Exclude Git Ignore** (earshinov) | **Explorer .gitignore Toggle** (timgthomas) | **Hide Git Ignored** (chrisbibby) | **GitIgnore Visual** (gdrenteria) |
| --- | :---: | :---: | :---: | :---: | :---: | :---: |
| **Marketplace Installs** | 9 (new) | ~45,000 | ~360 | ~810 | — | new (Jan 2026) |
| **Approach** | Toggles built-in `explorer.excludeGitIgnore` | `files.exclude` injection | Toggles built-in `explorer.excludeGitIgnore` | Toggles built-in `explorer.excludeGitIgnore` | Toggles built-in `explorer.excludeGitIgnore` | Visual badges only (no hiding) |
| **Explorer Toolbar Button** | ✅ | ❌ | ❌ | ❌ | ✅ | ❌ |
| **Status Bar Indicator** | ✅ | ❌ | ❌ | ❌ | ✅ | ❌ |
| **Command Palette** | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| **Keyboard Shortcut** | — | — | ✅ (Ctrl+Alt+E) | — | — | — |
| **Auto-refresh on `.gitignore` change** | ✅ (built-in) | ❌ | N/A (built-in) | N/A (built-in) | N/A (built-in) | ✅ (manual refresh) |
| **Preserves user `files.exclude`** | ✅ | ✅ | N/A | N/A | N/A | N/A |
| **Scope** | Global (user settings) | Workspace | Global (user settings) | Workspace | Workspace | Workspace |
| **Shows _which_ rule matched** | ❌ | ❌ | ❌ | ❌ | ❌ | ✅ (hover tooltip) |
| **Actively Maintained** | ✅ | ⚠️ (limited) | ✅ | ⚠️ (minimal) | ⚠️ (minimal) | ✅ |

## Contributing

Contributions are welcome! To get started:

```bash
git clone https://github.com/juniorraja/gitignored.git
cd gitignored
npm install
npm run compile
```

Press **F5** in VS Code to launch the Extension Development Host and test your changes.

To build a VSIX locally:

```bash
npm install -g @vscode/vsce
vsce package
```

Feel free to open an [issue](https://github.com/juniorraja/gitignored/issues) or submit a pull request.

## License

[MIT](LICENSE)
