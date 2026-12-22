import { spawnSync } from 'node:child_process';

const HUNK_HEADER_RE = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

function unquoteGitPath(rawPath) {
  if (rawPath.startsWith('"') && rawPath.endsWith('"')) {
    return JSON.parse(rawPath);
  }
  return rawPath;
}

function stripDiffPrefix(rawPath) {
  const clean = unquoteGitPath(rawPath);
  if (clean.startsWith('a/') || clean.startsWith('b/')) return clean.slice(2);
  return clean;
}

/**
 * Parse `git diff -U0 --find-renames --no-ext-diff` output into per-file hunks
 * preserving added, edited, deleted, moved, and renamed line coordinates.
 */
export function parseUnifiedZeroDiff(diffText) {
  if (typeof diffText !== 'string') {
    throw new TypeError('diffText must be a string');
  }
  const entries = [];
  let current = null;
  let currentHunk = null;

  for (const line of diffText.split('\n')) {
    if (line.startsWith('diff --git ')) {
      currentHunk = null;
      const match = /^diff --git ("(?:[^"\\]|\\.)+"|\S+) ("(?:[^"\\]|\\.)+"|\S+)$/.exec(line);
      if (!match) {
        throw new Error(`unparseable diff header: ${line}`);
      }
      current = {
        status: 'modified',
        oldPath: stripDiffPrefix(match[1]),
        newPath: stripDiffPrefix(match[2]),
        isBinary: false,
        hunks: [],
      };
      entries.push(current);
      continue;
    }
    if (!current) continue;

    if (line.startsWith('new file mode ')) {
      current.status = 'added';
    } else if (line.startsWith('deleted file mode ')) {
      current.status = 'deleted';
    } else if (line.startsWith('rename from ')) {
      current.status = 'renamed';
      current.oldPath = unquoteGitPath(line.slice('rename from '.length));
    } else if (line.startsWith('rename to ')) {
      current.status = 'renamed';
      current.newPath = unquoteGitPath(line.slice('rename to '.length));
    } else if (line.startsWith('Binary files ') || line === 'GIT binary patch') {
      current.isBinary = true;
    } else if (line.startsWith('@@ ')) {
      const match = HUNK_HEADER_RE.exec(line);
      if (!match) throw new Error(`unparseable hunk header: ${line}`);
      const oldStart = Number(match[1]);
      const oldCount = match[2] === undefined ? 1 : Number(match[2]);
      const newStart = Number(match[3]);
      const newCount = match[4] === undefined ? 1 : Number(match[4]);
      currentHunk = {
        oldStart,
        oldCount,
        newStart,
        newCount,
        removedLines: [],
        addedLines: [],
      };
      current.hunks.push(currentHunk);
    } else if (currentHunk) {
      if (line.startsWith('-') && !line.startsWith('--- ')) {
        currentHunk.removedLines.push(line.slice(1));
      } else if (line.startsWith('+') && !line.startsWith('+++ ')) {
        currentHunk.addedLines.push(line.slice(1));
      }
    }
  }
  return entries;
}

/**
 * Convert a diff hunk to the 1-based base-file line range to match against the
 * executed-line map. Pure insertions (oldCount === 0) expand to the immediately
 * surrounding base lines so tests executing the enclosing block are selected.
 */
export function hunkToBaseLineRange(hunk) {
  if (hunk.oldCount === 0) {
    const anchor = Math.max(1, hunk.oldStart);
    return [anchor, anchor + 1];
  }
  const start = Math.max(1, hunk.oldStart);
  const end = start + hunk.oldCount - 1;
  // Also include the adjacent line after a deletion/edit so moved/branch boundaries stay covered.
  return [start, end + (hunk.newCount > 0 ? 0 : 1)];
}

/**
 * Parse a flat string-literal i18n catalog object (e.g. `export const fooKo = { 'a.b': '...' }`).
 * Returns `{ mappable: false, reason }` whenever the file contains dynamic/computed keys,
 * non-catalog logic, or ambiguous syntax so the selector fails closed.
 */
export function parseSimpleTranslationCatalog(sourceText) {
  if (typeof sourceText !== 'string' || sourceText.trim().length === 0) {
    return { mappable: false, reason: 'empty-or-missing-catalog' };
  }
  // Reject non-data constructs (functions, conditionals, loops, computed property names).
  if (/\b(function|class|if|for|while|switch|return)\b|=>/.test(sourceText)) {
    return { mappable: false, reason: 'catalog-contains-executable-logic' };
  }
  const openBrace = sourceText.indexOf('{');
  const closeBrace = sourceText.lastIndexOf('}');
  if (openBrace < 0 || closeBrace <= openBrace) {
    return { mappable: false, reason: 'catalog-missing-object-literal' };
  }
  const body = sourceText.slice(openBrace + 1, closeBrace);
  if (/\[[^\]]+\]\s*:/.test(body)) {
    return { mappable: false, reason: 'catalog-contains-computed-key' };
  }

  // Keep the text that the token pattern does not read, so edits to it are never taken as no change.
  const comments = /'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"|\/\*[^]*?\*\/|\/\/.*/g;
  const unread = (text) => text.replace(comments, (part) => (part[0] === '/' ? '' : part));
  const entries = new Map();
  const spreads = new Set();
  // Match top-level spreads (`...otherKo`) and string-keyed string values (single/double/multiline).
  const tokenRe =
    /(?:\.\.\.([A-Za-z_$][A-Za-z0-9_$]*))|(?:'([^'\\\n]+)'|"([^"\\\n]+)")\s*:\s*('(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*")/g;
  let match;
  while ((match = tokenRe.exec(body)) !== null) {
    if (match[1]) {
      spreads.add(match[1]);
    } else {
      const key = match[2] ?? match[3];
      const rawValue = match[4];
      entries.set(key, rawValue);
    }
  }
  if (entries.size === 0 && spreads.size === 0) {
    return { mappable: false, reason: 'catalog-no-extractable-keys' };
  }
  const rest = unread(sourceText.replace(body, () => body.replace(tokenRe, '')));
  return { mappable: true, entries, spreads, rest: rest.replace(/[\s,]/g, '') };
}

/**
 * Diff two versions of a translation catalog file and return changed keys.
 * If spread structure changes or either version cannot be safely parsed, fail closed.
 */
export function extractChangedTranslationKeys(oldSource, newSource) {
  const oldParsed = parseSimpleTranslationCatalog(oldSource);
  const newParsed = parseSimpleTranslationCatalog(newSource);
  if (!oldParsed.mappable || !newParsed.mappable) {
    return {
      mappable: false,
      reason: !oldParsed.mappable ? oldParsed.reason : newParsed.reason,
      changedKeys: [],
    };
  }
  // Changing which sub-catalogs are spread into ko.ts / localizedCopy.ts affects many keys.
  const oldSpreads = [...oldParsed.spreads].sort().join(',');
  const newSpreads = [...newParsed.spreads].sort().join(',');
  if (oldSpreads !== newSpreads) {
    return { mappable: false, reason: 'catalog-spread-structure-changed', changedKeys: [] };
  }
  if (oldParsed.rest !== newParsed.rest) {
    return { mappable: false, reason: 'catalog-unread-syntax-changed', changedKeys: [] };
  }

  const changedKeys = [];
  const allKeys = new Set([...oldParsed.entries.keys(), ...newParsed.entries.keys()]);
  for (const key of allKeys) {
    if (oldParsed.entries.get(key) !== newParsed.entries.get(key)) {
      changedKeys.push(key);
    }
  }
  return { mappable: true, reason: 'translation-key-diff', changedKeys: changedKeys.sort() };
}

/**
 * Diff a branch from its merge base, or with `direct` the exact difference between two revisions.
 * A merge base hides changes that only `baseSha` has, which matters when `baseSha` is not an ancestor.
 */
export function runGitUnifiedZeroDiff(baseSha, headSha, repoRoot, { direct = false } = {}) {
  const range = direct ? [baseSha, headSha] : [`${baseSha}...${headSha}`];
  const res = spawnSync('git', ['diff', '-U0', '--find-renames', '--no-ext-diff', ...range, '--'], {
    cwd: repoRoot,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  if (res.error || res.status !== 0) {
    throw new Error(res.stderr?.trim() || 'git diff failed');
  }
  return parseUnifiedZeroDiff(res.stdout);
}

export function readGitFileAtRevision(sha, relPath, repoRoot) {
  const res = spawnSync('git', ['show', `${sha}:${relPath}`], {
    cwd: repoRoot,
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  });
  if (res.error || res.status !== 0) return null;
  return res.stdout;
}

/** Match changed translation catalog keys against per-test translation maps, failing closed if unmappable. */
export function matchI18nCatalogTests(
  testsMap,
  entry,
  headTestSet,
  baseSha,
  headSha,
  readFileAtRev,
) {
  const keyDiff = extractChangedTranslationKeys(
    readFileAtRev(baseSha, entry.oldPath),
    readFileAtRev(headSha, entry.newPath),
  );
  if (!keyDiff.mappable) {
    return { mappable: false, reason: keyDiff.reason, matches: [] };
  }
  const changedKeySet = new Set(keyDiff.changedKeys);
  const matches = [];
  for (const [testFile, record] of Object.entries(testsMap)) {
    if (!headTestSet.has(testFile)) continue;
    if (record.dynamicTranslationAccess) {
      matches.push({ testFile, reason: 'dynamic-translation-access' });
    } else if (record.translationKeys?.some((k) => changedKeySet.has(k))) {
      matches.push({ testFile, reason: 'translation-key' });
    } else if (record.files?.[entry.oldPath] && !record.files?.['apps/mobile/src/i18n/ko.ts']) {
      matches.push({ testFile, reason: 'direct-i18n-subcatalog' });
    }
  }
  return { mappable: true, reason: 'translation-key-diff', matches };
}
