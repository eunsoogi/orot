/**
 * Tools that neither the iOS compile nor the Swift host regressions execute or read. Everything else
 * under scripts/ci/ and .github/actions/ selects both Mac checks, including files nobody has judged.
 * To add an entry, prove that no tool of either check uses it and extend the guard in
 * tests/mac-check-exclusions.test.mjs in the same change. A directory ends with a slash.
 */
export const MAC_CHECK_EXCLUSIONS = Object.freeze([
  'scripts/ci/tests/',
  'scripts/ci/reviewed-model-location-checks.mjs',
  'scripts/ci/reviewed-screen-observers.mjs',
  'scripts/ci/mobile-direct-reader-inventory.mjs',
]);

const TOOL_ROOTS = ['scripts/ci/', '.github/actions/'];

export const isExcludedTool = (path) =>
  MAC_CHECK_EXCLUSIONS.some((entry) =>
    entry.endsWith('/') ? path.startsWith(entry) : path === entry,
  );

export const isMacCheckTool = (path) =>
  TOOL_ROOTS.some((root) => path.startsWith(root)) && !isExcludedTool(path);
