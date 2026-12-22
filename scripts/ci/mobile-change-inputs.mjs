import { createRequire } from 'node:module';
import { isMobileTestPath } from './mobile-direct-reader-discovery.mjs';

const { isTrackedSourcePath } = createRequire(import.meta.url)('../jest/test-map-support.cjs');

const CODE_EXTENSION_RE = /\.[jt]sx?$|\.[cm]js$/;

const FULL_FALLBACK_PATTERNS = [
  /(^|\/)(package\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml|tsconfig.*\.json|\.nvmrc|\.npmrc)$/,
  /^apps\/mobile\/(jest\.config\.|babel\.config\.|metro\.config\.|app\.json)/,
  /^apps\/mobile\/test-support\//,
  /^scripts\/jest\//,
  /^scripts\/ci\/(mobile-(test-map|shadow-|direct-reader)|run-mobile-shadow-pilot)/,
  /^vendor\/patches\//,
];

/**
 * Written documentation is the only input known to be outside every import. A test can reach it only
 * by reading the file, and file readers are part of every selection.
 */
const PROSE_PATTERN = /^(?:docs\/.+\.(?:md|png|jpe?g|gif|svg|webp)|[^/]+\.md)$/;

/**
 * Decide what the per-test line map can say about one changed file.
 *
 * `ignored` and `test` need no map. `lines` means the map recorded this exact file, so its lines
 * identify the affected tests. Everything else is `unresolved` and requires the full suite: a path
 * missing from the map proves nothing, because the map records only some directories and a test can
 * import, mock or resolve a file without executing a line of it.
 */
export function classifyMobileChange(entry, mappedFiles) {
  const paths = [...new Set([entry.oldPath, entry.newPath].filter(Boolean))];
  const path = entry.newPath || entry.oldPath;
  const unresolved = (label, reason) => ({ kind: 'unresolved', path, label, reason });

  if (paths.length === 0) return unresolved('unknown-change', 'missing-path');
  if (paths.every((p) => PROSE_PATTERN.test(p))) return { kind: 'ignored' };
  if (paths.some((p) => FULL_FALLBACK_PATTERNS.some((re) => re.test(p)))) {
    return unresolved('config-or-shared-setup', 'config-or-shared-setup');
  }
  // A test renamed to or from a helper is also a new or removed module, so both names must be tests.
  if (paths.every(isMobileTestPath)) return { kind: 'test' };
  if (!paths.every(isTrackedSourcePath)) return unresolved('untracked-input', 'outside-line-map');
  if (entry.isBinary || !paths.every((p) => CODE_EXTENSION_RE.test(p))) {
    return unresolved('unresolved-fixture', 'non-code-or-fixture');
  }
  if (entry.status === 'added') return unresolved('new-source-file', 'new-source-file-unmapped');
  // jest.mock and module resolution need the file to exist even when none of its lines run.
  if (entry.status !== 'modified') {
    return unresolved('removed-or-renamed-source', 'module-resolution-unmapped');
  }
  if (!mappedFiles.has(entry.oldPath)) return unresolved('unmapped-source', 'no-recorded-lines');
  return { kind: 'lines' };
}
