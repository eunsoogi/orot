import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = fileURLToPath(new URL('../../', import.meta.url));

/**
 * Every file that decides which tests are proposed or how a comparison is judged. A comparison only
 * describes the code that made it, so changing any of these files starts a new qualifying sample.
 * The reviewed direct-reader inventory is absent on purpose: it cannot change a selection.
 */
export const SELECTOR_SOURCES = Object.freeze([
  'scripts/ci/mobile-change-inputs.mjs',
  'scripts/ci/mobile-direct-reader-discovery.mjs',
  'scripts/ci/mobile-selector-version.mjs',
  'scripts/ci/mobile-shadow-compare.mjs',
  'scripts/ci/mobile-shadow-selector.mjs',
  'scripts/ci/mobile-test-diff-parser.mjs',
  'scripts/ci/mobile-test-map-collector.mjs',
  'scripts/ci/run-mobile-shadow-pilot.mjs',
  'scripts/jest/test-map-environment.cjs',
  'scripts/jest/test-map-support.cjs',
]);

/** Fingerprint the checked-out selector so that samples from different versions never mix. */
export function resolveSelectorVersion(
  read = (path) => readFileSync(resolve(REPO_ROOT, path), 'utf8'),
) {
  const hash = createHash('sha256');
  for (const path of SELECTOR_SOURCES) hash.update(`${path}\0${read(path)}\0`);
  return hash.digest('hex');
}
