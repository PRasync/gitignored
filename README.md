# .gitignored

**Hide ignored files in one click. Know your `.gitignore` works.**

- 👁️ **Toggle:** hide or show ignored files in the Explorer
- 📌 **Keep visible:** still see useful ignored files, like `.env`
- 🩺 **Health check:** find exposed secrets and rules that do nothing, then fix them
- 🔍 **Impact preview:** see which files a rule affects before you save
- 💬 **Explanations:** hover over any rule to read it in plain English

![Hiding and showing ignored files from the Explorer toolbar](resources/gitignored-toggle-demo.gif)

## Quick start

1. Install the extension and open a project with a `.gitignore`.
2. Click the eye icon at the top of the Explorer to hide ignored files. Click again to show them.
3. Want to keep `.env` in view? Press **Ctrl+,**, search for **Keep Visible**, and add it.
4. Open your `.gitignore` and click **Check health** at the top.

## Guides

### Hide and show ignored files

Use whichever is closest:

- The eye icon in the Explorer toolbar
- The `.gitignore: visible` / `.gitignore: hidden` item in the status bar
- **Toggle .gitignore'd Files** in the Command Palette

Your choice is saved in your user settings, so it applies to all projects. Project files are never changed by the toggle.

### Keep some files visible

Some ignored files, like `.env`, are still useful every day. To keep them in the Explorer while everything else is hidden:

1. Press **Ctrl+,** (**Cmd+,** on Mac) to open Settings.
2. Search for **Keep Visible**.
3. Click **Add Item**, type a name like `.env`, and click **OK**.

![Adding .env to the Keep Visible setting](resources/gitignored-keep-visible.png)

You can use any `.gitignore` pattern, such as `.env.*`. Prefer JSON? Add this to your user `settings.json`:

```json
"gitignoreToggle.keepVisible": [".env", ".env.*"]
```

> Needs a recent VS Code version that supports `!` exceptions in `files.exclude`. On older versions, these files stay hidden.

### Check your .gitignore's health

Click **Check health** at the top of a `.gitignore`, or run **Check .gitignore Health** from the Command Palette. Select a result to fix it.

![Finding and fixing problems with the health check](resources/gitignored-health-demo.gif)

| It finds | You can |
|---|---|
| Files that may hold secrets, and Git tracks them | Ignore them and stop tracking |
| Files that may hold secrets, and are not ignored | Add them to `.gitignore` |
| Ignored files that Git still tracks | Stop tracking them |
| Repeated rules | Remove the extra line |
| Rules with no effect right now | Go to the rule |

**Stop tracking** keeps your local file. Your next commit removes it from Git.

> Secrets are found by file name only, not by content. If a real secret was already committed, change it: old commits keep a copy.

### Preview changes before you save

Edit a `.gitignore`, and the line at the top tells you what will change. Click it to see the files.

![Previewing which files a new rule ignores](resources/gitignored-impact-demo.gif)

Git does the matching, so you see what you get after saving. With delayed auto save, it counts changes since you opened the file.

### Understand a rule

Each rule shows how many files it matches. Hover over a rule to see what it does.

![Hovering over a rule to see its explanation](resources/gitignored-hover.png)

## Commands and settings

| Command | What it does |
|---|---|
| **Toggle .gitignore'd Files** | Hide or show ignored files |
| **Check .gitignore Health** | List problems and fix them |
| **Preview Impact of .gitignore Changes** | List files your edits affect. Shown when a `.gitignore` is open |

| Setting | Default | What it does |
|---|---|---|
| `gitignoreToggle.keepVisible` | `[]` | Files to keep visible while ignored files are hidden |

## Compared with VS Code alone

VS Code can hide ignored files with its `explorer.excludeGitIgnore` setting. This extension uses that same setting and adds the rest:

| | VS Code | .gitignored |
|---|:---:|:---:|
| Hide ignored files | ✅ | ✅ |
| One-click button and status bar | ❌ | ✅ |
| Health check with fixes | ❌ | ✅ |
| Impact preview | ❌ | ✅ |
| Match counts and explanations | ❌ | ✅ |

## Good to know

- The health check and impact preview need Git and a Git repository.
- If a project sets `explorer.excludeGitIgnore` in its own settings, that value wins over the toggle. You'll see a warning.
- **Upgrading from 1.1.0 or older?** The extension removes its old entries from `.vscode/settings.json` the first time you open each project. If files were hidden there, they show again until you click the toggle.

## Contributing

Ideas and bug reports are welcome. [Open an issue](https://github.com/PRasync/gitignored/issues) or send a pull request.

```bash
git clone https://github.com/PRasync/gitignored.git
cd gitignored
npm install
npm test
```

Tests need Node 22. Press **F5** in VS Code to try your changes.

## License

[MIT](LICENSE)
