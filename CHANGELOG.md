# Changelog

## Unreleased

### New Features
- **Health check:** find files that may hold secrets, ignored files Git still tracks, repeated rules, and rules with no effect. Fix most of them from the list
- **Impact preview:** see which files your unsaved `.gitignore` changes affect, before you save
- Repeated rules fade in the editor, with a quick fix

### Improvements
- Match counts no longer restart or flicker on every edit, and run far fewer searches
- Calmer status bar: no more yellow background while files are hidden
- Smaller package

## 1.2.0 — 28 December 2026

### Changed
- The toggle now uses VS Code's `explorer.excludeGitIgnore` in your user settings. It no longer creates or edits `.vscode/settings.json`, and it applies to all projects
- Old entries are removed from `.vscode/settings.json` the first time each project is opened
- `gitignoreToggle.hidden` is deprecated

### New Features
- `gitignoreToggle.keepVisible` setting to keep chosen files, like `.env`, visible (#2)

### Bug Fixes
- Match patterns with a middle slash, like `foo/bar`, from the `.gitignore` folder only, as Git does
- Keep match counts correct while files are hidden, and in nested `.gitignore` files
- Keep the status bar correct when saving settings fails

### Maintenance
- Add unit tests

## 1.1.0 — 19 April 2026

### New Features
- Hover tooltips for .gitignore patterns showing plain-English explanations
- Inline decorations displaying match counts for each pattern
- Theme-aware colors for decorations (CodeLens style)
- Activate on .gitignore language mode

### Bug Fixes
- Resolve path issues in .gitignore handling
- Improve pattern parsing

### Refactoring
- Modularize gitignore handling with dedicated parser and decorator modules
- Add gitignoreParser.ts, patternDecorator.ts, and toggleManager.ts

### Documentation
- Expand README with .gitignored comparison and features

### Maintenance
- Add GitHub Actions workflow for automated release

## 1.0.0 — 8th April 2026
- Initial release
- Toggle .gitignore'd files via Explorer toolbar, status bar, or Command Palette
- Auto-updates when .gitignore changes on disk
- Per-workspace state persistence
