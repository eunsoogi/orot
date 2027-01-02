import { execFileSync } from 'node:child_process';
import { statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isExcludedTool, isMacCheckTool } from './mac-check-exclusions.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));

// Include whole trees: the runner builds a temporary Package.swift, reads
// source fragments through Node helpers and resolves transitive ObjC headers. Test-target sources stay
// inputs because the runner names their folder. CI tools and actions join in isMacCheckTool.
const roots = [
  'apps/mobile/ios/',
  'scripts/tests/',
  'scripts/native-cache/',
  'scripts/native-storage/',
  '.github/workflows/',
];
const anchors = [
  'scripts/tests/native-swift-regressions-host.sh',
  'scripts/tests/host-file-protection-capability.swift',
  'scripts/native-storage/run-host-tests.sh',
  'scripts/tests/MedicationDoseCursorTests.swift',
  'apps/mobile/ios/OrotMobile/MedicationDoseCursor.swift',
  '.github/actions/ios-host-bootstrap/action.yml',
  '.github/actions/ios-host-dependencies/action.yml',
  '.github/workflows/unit-test.yml',
  'scripts/ci/run-command.sh',
  '.nvmrc',
];

/** Match whole native, test, CI, action and workflow trees, except the reviewed tool exclusions, plus
 * Swift, manifest and toolchain files anywhere. */
export function isHostInput(path) {
  return (
    roots.some((root) => path.startsWith(root)) ||
    isMacCheckTool(path) ||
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

/** Return why a complete selection needs the host, or null when only excluded tools caused it. A CI tool
 * change selects every check without looking at the other paths, so the remaining paths are selected
 * again and keep their own reason. */
function completeSelectionReason(selection, reselect) {
  if (!reselect || selection.reason !== 'ci-tool-change') return selection.reason;
  try {
    const remaining = selection.paths.filter((path) => !isExcludedTool(path));
    const rest = remaining.length ? reselect(remaining) : null;
    return rest?.all ? rest.reason : null;
  } catch {
    return selection.reason;
  }
}

/** Decide whether Swift host regressions may be skipped.
 * Honors OROT_FORCE_SWIFT_HOST as an immediate rollback switch and fails closed on empty diffs and on
 * selection.all, except for excluded tools. Returns 'unchanged' only when every changed path falls
 * outside host inputs and complete() passes.
 */
export function hostReason(selection, force, complete = checkoutComplete, reselect = null) {
  if (force) return 'forced';
  const required = selection.all ? completeSelectionReason(selection, reselect) : null;
  if (required || !selection.paths.length) return required ?? selection.reason;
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
  { force = false, complete = checkoutComplete, checkRecovery = null, reselect = null } = {},
) {
  const reason = hostReason(selection, force, complete, reselect);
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
