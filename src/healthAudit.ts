import * as fs from 'fs/promises';
import * as path from 'path';
import { listFiles, listIgnored, matchRules, Repository } from './git';
import { parsePattern } from './gitignoreParser';

export interface RuleLocation {
  /** Path of the .gitignore, relative to the repository root. */
  file: string;
  /** Zero-based line. */
  line: number;
  pattern: string;
}

export interface DuplicateRule {
  line: number;
  firstLine: number;
  pattern: string;
}

export interface HealthReport {
  /** Files that may hold secrets and are already in Git. */
  trackedSecrets: string[];
  /** Files that may hold secrets and that Git would add. */
  exposedSecrets: string[];
  /** Files Git keeps tracking although a rule ignores them. */
  trackedIgnored: string[];
  duplicates: (RuleLocation & { firstLine: number })[];
  /** Rules that decide nothing right now: no match, or another rule already covers it. */
  unused: RuleLocation[];
}

const SECRET_NAMES = [
  '.env', '.env.*', '*.pem', '*.key', '*.p12', '*.pfx', '*.jks', '*.keystore',
  'id_rsa', 'id_dsa', 'id_ecdsa', 'id_ed25519',
  'credentials.json', 'service-account*.json', 'secrets.json', 'secrets.yml', 'secrets.yaml'
];
const SECRET_PATHSPECS = SECRET_NAMES.map(name => `:(glob,icase)**/${name}`);
const TEMPLATE_FILE = /\.(example|sample|template|tmpl|dist|defaults?|vault)$/i;

/** Finds repeated rules. A repeat after an opposite rule (`a`, `!a`, `a`) still has an effect. */
export function findDuplicateRules(text: string): DuplicateRule[] {
  const seen = new Map<string, number>();
  const duplicates: DuplicateRule[] = [];
  let lastWasNegation: boolean | undefined;
  text.split('\n').forEach((content, line) => {
    const pattern = parsePattern(content);
    if (!pattern) { return; }
    // Rules of the other kind in between can change what a repeat does.
    if (pattern.isNegation !== lastWasNegation) { seen.clear(); }
    lastWasNegation = pattern.isNegation;
    const firstLine = seen.get(pattern.raw);
    if (firstLine === undefined) {
      seen.set(pattern.raw, line);
    } else {
      duplicates.push({ line, firstLine, pattern: pattern.raw });
    }
  });
  return duplicates;
}

export async function auditRepository({ git, root, prefix }: Repository, signal?: AbortSignal): Promise<HealthReport> {
  const inFolder = (file: string) => file.startsWith(prefix);
  const secretsOnly = (files: string[]) => files.filter(f => inFolder(f) && !TEMPLATE_FILE.test(f));

  const [trackedSecrets, exposedSecrets, trackedIgnored, ignored, gitignores] = await Promise.all([
    listFiles(git, ['-c', '--', ...SECRET_PATHSPECS], signal),
    listFiles(git, ['-o', '--exclude-standard', '--', ...SECRET_PATHSPECS], signal),
    listFiles(git, ['-c', '-i', '--exclude-standard'], signal),
    listIgnored(git, signal),
    listFiles(git, ['-c', '-o', '--exclude-standard', '--', ':(glob)**/.gitignore'], signal)
  ]);

  const used = new Set<string>();
  for (const { rule } of await matchRules(git, [...ignored, ...trackedIgnored], signal)) {
    if (rule) { used.add(`${rule.source}\0${rule.line - 1}`); }
  }

  const duplicates: HealthReport['duplicates'] = [];
  const unused: RuleLocation[] = [];
  await Promise.all(gitignores.filter(inFolder).map(async file => {
    let text: string;
    try {
      text = await fs.readFile(path.join(root, file), 'utf8');
    } catch {
      return; // tracked, but deleted on disk
    }
    const repeated = findDuplicateRules(text);
    duplicates.push(...repeated.map(d => ({ file, ...d })));

    // Git credits the last matching rule, so a used repeat means its first copy is used too.
    const skip = new Set(repeated.flatMap(d => used.has(`${file}\0${d.line}`) ? [d.line, d.firstLine] : [d.line]));
    text.split('\n').forEach((content, line) => {
      const pattern = parsePattern(content);
      if (!pattern || pattern.isNegation || skip.has(line) || used.has(`${file}\0${line}`)) { return; }
      unused.push({ file, line, pattern: pattern.raw });
    });
  }));

  const byLocation = (a: RuleLocation, b: RuleLocation) => a.file.localeCompare(b.file) || a.line - b.line;
  const secrets = secretsOnly(trackedSecrets);
  return {
    trackedSecrets: secrets,
    exposedSecrets: secretsOnly(exposedSecrets),
    trackedIgnored: trackedIgnored.filter(f => inFolder(f) && !secrets.includes(f)),
    duplicates: duplicates.sort(byLocation),
    unused: unused.sort(byLocation)
  };
}

/** A rule that ignores exactly this path, relative to the .gitignore's folder. */
export function ruleForPath(relativePath: string): string {
  return '/' + relativePath.replace(/[\\*?[]/g, '\\$&').replace(/ $/, '\\ ');
}

/** Keeps the local file, drops it from the next commit. */
export async function stopTracking({ git }: Repository, file: string): Promise<void> {
  await git(['--literal-pathspecs', 'rm', '--cached', '--quiet', '--', file]);
}
