import { execFileSync } from 'node:child_process';
import { statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));

// Include whole trees: the runner builds a temporary Package.swift, reads
// source fragments through Node helpers and resolves transitive ObjC headers.
const roots = [
  'apps/mobile/ios/',
  'scripts/tests/',
  'scripts/ci/',
  '.github/actions/',
  '.github/workflows/',
];
const anchors = [
  'scripts/tests/native-swift-regressions-host.sh',
  'scripts/tests/host-file-protection-capability.swift',
  'scripts/tests/MedicationDoseCursorTests.swift',
  'apps/mobile/ios/OrotMobile/MedicationDoseCursor.swift',
  '.github/actions/ios-host-bootstrap/action.yml',
  '.github/workflows/unit-test.yml',
  'scripts/ci/run-command.sh',
  '.nvmrc',
];

/** Match whole native, test, CI, action and workflow trees plus Swift, manifest and toolchain files anywhere. */
export function isHostInput(path) {
  return (
    roots.some((root) => path.startsWith(root)) ||
    /(?:^|\/)(?:Package\.swift|Package\.resolved|\.swift-version|\.xcode-version|\.tool-versions|\.nvmrc|\.swiftformat|\.swiftpm\/.*|.*\.xcconfig|.*\.swift)$/.test(
      path,
    )
  );
}

/** Verify anchor files are tracked in HEAD and every tracked host input exists on disk under root.
 * Runs against root rather than process.cwd() so external working directories cannot hide a complete checkout.
 * Partial checkouts or missing files return false or throw so the caller fails closed to running the host.
 */
export function checkoutComplete(root = ROOT) {
  const files = new Set(
    execFileSync('git', ['ls-tree', '-rz', '--name-only', 'HEAD'], {
      cwd: root,
      encoding: 'utf8',
      maxBuffer: 32 * 1024 * 1024,
    })
      .split('\0')
      .filter(isHostInput),
  );
  return (
    anchors.every((file) => files.has(file)) &&
    [...files].every((file) => statSync(join(root, file)).isFile())
  );
}

/** Decide whether Swift host regressions may be skipped.
 * Honors OROT_FORCE_SWIFT_HOST as an immediate rollback switch, fails closed on selection.all or empty diffs,
 * and returns 'unchanged' only when every changed path falls outside host inputs and complete() passes.
 */
export function hostReason(selection, force, complete = checkoutComplete) {
  if (force) return 'forced';
  if (selection.all || !selection.paths.length) return selection.reason;
  if (selection.paths.some(isHostInput)) return 'host-input';
  try {
    if (complete()) return 'unchanged';
  } catch {
    // An unreadable tree or a missing file cannot justify skipping the host.
  }
  return 'inventory-unavailable';
}

/** Combine path/inventory selection with automatic missed-failure recovery before skipping the Mac.
 * Keeps hostReason synchronous while failing closed if the trusted main recovery check fails or errors.
 */
export async function resolveHostDecision(
  selection,
  { force = false, complete = checkoutComplete, checkRecovery = null } = {},
) {
  const reason = hostReason(selection, force, complete);
  if (reason !== 'unchanged') return { run: true, reason };
  if (!checkRecovery) return { run: false, reason: 'unchanged' };
  try {
    const recovery = await checkRecovery();
    if (recovery?.healthy === true) {
      return { run: false, reason: 'unchanged', recovery };
    }
    return { run: true, reason: recovery?.reason || 'recovery-check-unavailable', recovery };
  } catch {
    return { run: true, reason: 'recovery-check-unavailable' };
  }
}
