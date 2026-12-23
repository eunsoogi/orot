import { execFileSync } from 'node:child_process';
import { statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkoutFiles } from './repository-files.mjs';
import { isHostTool, swiftHostInputs } from './swift-host-inputs.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));

// Host tests and iOS sources count as whole trees: the runner builds a temporary Package.swift, reads
// source fragments through Node helpers and resolves transitive ObjC headers. Workflows also count.
const roots = ['apps/mobile/ios/', 'scripts/tests/', '.github/workflows/'];
// Narrowed to the tools the host job reaches, or whole when its reads cannot be bounded.
const toolRoots = ['scripts/ci/', '.github/actions/'];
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

let rootInputs;

/** Derive the host's inputs from this checkout once. Null keeps the whole trees. */
function hostInputs() {
  if (rootInputs === undefined) {
    try {
      rootInputs = swiftHostInputs(checkoutFiles(ROOT));
    } catch {
      rootInputs = null;
    }
  }
  return rootInputs;
}

/** Match native and host test trees, workflows, the tools the host job reaches, and Swift, manifest and
 * toolchain files anywhere, except files the host is proven not to read. */
export function isHostInput(path, inputs = hostInputs()) {
  if (inputs?.unread.has(path)) return false;
  return (
    roots.some((root) => path.startsWith(root)) ||
    (inputs ? isHostTool(path, inputs) : toolRoots.some((root) => path.startsWith(root))) ||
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
      .filter((path) => isHostInput(path)),
  );
  return (
    anchors.every((file) => files.has(file)) &&
    [...files].every((file) => statSync(join(root, file)).isFile())
  );
}

// The check policy selects everything for these path kinds without looking at the other paths.
const TOOL_REASONS = new Set(['ci-tool-change', 'local-action-change']);

/** Return why a complete selection still needs the host, or null when only tools that the host does not
 * reach caused it. The remaining paths are selected again, so a dependency or an unknown file that the
 * tool change hid keeps its own reason. */
function completeSelectionReason(selection, reselect) {
  if (!reselect || !TOOL_REASONS.has(selection.reason) || !selection.paths.length)
    return selection.reason;
  try {
    const others = selection.paths.filter(
      (path) => !toolRoots.some((root) => path.startsWith(root)),
    );
    const remaining = others.length ? reselect(others) : null;
    return remaining?.all ? remaining.reason : null;
  } catch {
    return selection.reason;
  }
}

/** Decide whether Swift host regressions may be skipped.
 * Honors OROT_FORCE_SWIFT_HOST as an immediate rollback switch and fails closed on empty diffs and on
 * complete selections, except the unreached tools above. Returns 'unchanged' only when every changed
 * path falls outside host inputs and complete() passes.
 */
export function hostReason(selection, force, complete = checkoutComplete, reselect = null) {
  if (force) return 'forced';
  const required = selection.all ? completeSelectionReason(selection, reselect) : null;
  if (required || !selection.paths.length) return required ?? selection.reason;
  if (selection.paths.some((path) => isHostInput(path))) return 'host-input';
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
