import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { listFiles, listIgnored, matchRules, Repository } from './git';

/** What Git sees with the rules saved on disk. */
export interface Baseline {
  untracked: string[];
  /** Tracked files that no saved rule ignores. */
  tracked: string[];
  ignored: string[];
  gitignores: string[];
}

export interface Impact {
  ignored: string[];
  /** Newly matched, but already tracked, so Git keeps them. */
  stillTracked: string[];
  revealed: string[];
}

export async function loadBaseline({ git }: Repository, signal?: AbortSignal): Promise<Baseline> {
  const [allTracked, trackedIgnored, untracked, ignored] = await Promise.all([
    listFiles(git, ['-c'], signal),
    listFiles(git, ['-c', '-i', '--exclude-standard'], signal),
    listFiles(git, ['-o', '--exclude-standard'], signal),
    listIgnored(git, signal)
  ]);
  const skip = new Set(trackedIgnored);
  return {
    untracked,
    tracked: allTracked.filter(f => !skip.has(f)),
    ignored,
    gitignores: [...allTracked, ...untracked].filter(f => path.posix.basename(f) === '.gitignore')
  };
}

/**
 * Compares unsaved .gitignore text with the saved rules. Git itself does the matching, against a
 * temporary folder that holds only the .gitignore files, so the real project is never touched.
 */
export async function computeImpact(repo: Repository, baseline: Baseline, gitignore: string, text: string, signal?: AbortSignal): Promise<Impact> {
  const shadow = await fs.mkdtemp(path.join(os.tmpdir(), 'gitignored-'));
  const useShadow = [`--git-dir=${repo.gitDir}`, `--work-tree=${shadow}`, '-C', shadow];
  const copyRules = async (file: string) => {
    if (file === gitignore) { return; }
    const target = path.join(shadow, file);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.copyFile(path.join(repo.root, file), target).catch(() => { /* deleted on disk */ });
  };

  try {
    await Promise.all(baseline.gitignores.map(copyRules));
    const edited = path.join(shadow, gitignore);
    await fs.mkdir(path.dirname(edited), { recursive: true });
    await fs.writeFile(edited, text);

    // Folders must exist for Git to apply folder-only rules to them.
    const folders = baseline.ignored.filter(f => f.endsWith('/'));
    for (const folder of folders) { await fs.mkdir(path.join(shadow, folder), { recursive: true }); }

    const candidates = [...baseline.untracked, ...baseline.tracked, ...baseline.ignored.map(f => f.replace(/\/$/, ''))];
    const nowIgnored = new Set(
      (await matchRules(repo.git, candidates, signal, useShadow)).filter(m => m.ignored).map(m => m.path)
    );

    const revealed = baseline.ignored.filter(f => !f.endsWith('/') && !nowIgnored.has(f));
    const opened = folders.filter(f => !nowIgnored.has(f.slice(0, -1)));
    if (opened.length > 0) {
      // Only now is it worth listing what those folders contain.
      const contents = await listFiles(repo.git, ['-o', '--', ...opened.map(f => `:(literal)${f}`)], signal);
      await Promise.all(contents.filter(f => path.posix.basename(f) === '.gitignore').map(copyRules));
      revealed.push(...(await matchRules(repo.git, contents, signal, useShadow)).filter(m => !m.ignored).map(m => m.path));
    }

    return {
      ignored: baseline.untracked.filter(f => nowIgnored.has(f)),
      stillTracked: baseline.tracked.filter(f => nowIgnored.has(f)),
      revealed
    };
  } finally {
    await fs.rm(shadow, { recursive: true, force: true });
  }
}
