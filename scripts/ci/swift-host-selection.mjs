import { execFileSync } from 'node:child_process';
import { statSync } from 'node:fs';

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

export function isHostInput(path) {
  return (
    roots.some((root) => path.startsWith(root)) ||
    /(?:^|\/)(?:Package\.swift|Package\.resolved|\.swift-version|\.xcode-version|\.tool-versions|\.nvmrc|\.swiftformat|\.swiftpm\/.*|.*\.xcconfig|.*\.swift)$/.test(
      path,
    )
  );
}

function checkoutComplete() {
  const files = new Set(
    execFileSync('git', ['ls-tree', '-rz', '--name-only', 'HEAD'], {
      encoding: 'utf8',
      maxBuffer: 32 * 1024 * 1024,
    })
      .split('\0')
      .filter(isHostInput),
  );
  return (
    anchors.every((file) => files.has(file)) && [...files].every((file) => statSync(file).isFile())
  );
}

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
