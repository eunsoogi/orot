import assert from 'node:assert/strict';
import test from 'node:test';
import {
  findPhysicalDeviceDataHazards,
  trackedFiles,
} from '../verify-physical-device-data-safety.mjs';

// Synthetic script text only; nothing here touches a device or CoreDevice.
const ids = (path, text) => findPhysicalDeviceDataHazards([{ path, text }]).map((f) => f.id);

test('repository scripts, workflows and configuration never reach a paired device data container', () => {
  assert.deepEqual(findPhysicalDeviceDataHazards(trackedFiles()), []);
});

test('deleting under the CoreDevice mount is refused in any script form', () => {
  assert.deepEqual(ids('scripts/cleanup.sh', 'rm -rf ~/Library/Developer/CoreDevice/DeviceFS/*'), [
    'coredevice-path',
  ]);
  assert.deepEqual(
    ids(
      'scripts/cleanup.mjs',
      "rmSync(join(home, 'Library/Developer/CoreDevice'), { recursive: true })",
    ),
    ['coredevice-path'],
  );
  assert.deepEqual(
    ids('.github/workflows/x.yml', 'find "$HOME/Library/Developer/CoreDevice" -delete'),
    ['coredevice-path'],
  );
});

test('unpairing and writing device app data are refused, including split and array forms', () => {
  assert.deepEqual(ids('scripts/a.sh', 'xcrun devicectl manage unpair --device "$DEV"'), [
    'devicectl-unpair',
  ]);
  assert.deepEqual(
    ids('scripts/b.mjs', "execFileSync('xcrun', ['devicectl', 'manage', 'unpair'])"),
    ['devicectl-unpair'],
  );
  assert.deepEqual(
    ids(
      'scripts/c.sh',
      'xcrun devicectl device copy to \\\n  --device "$DEV" --domain-type appDataContainer --source x --destination y',
    ),
    ['devicectl-copy-to'],
  );
  assert.deepEqual(
    ids('scripts/d.sh', 'xcrun devicectl device install app --remove-existing-content Orot.app'),
    ['remove-existing-content'],
  );
});

test('read-only device copies, ordinary installs and prose are allowed', () => {
  for (const text of [
    'xcrun devicectl device copy from --device "$DEV" --domain-type appDataContainer --source Library/Caches/x --destination x',
    'xcrun devicectl device install app --device "$DEV" Orot.app',
    'xcrun devicectl list devices',
  ])
    assert.deepEqual(ids('scripts/ok.sh', text), [], text);
  // The rule is explained in documentation, which is not scanned.
  assert.deepEqual(
    ids('docs/development.md', 'Never rm ~/Library/Developer/CoreDevice/DeviceFS.'),
    [],
  );
});

test('findings name the file and line so the author can fix the exact command', () => {
  assert.deepEqual(
    findPhysicalDeviceDataHazards([
      { path: 'scripts/e.sh', text: 'echo start\nxcrun devicectl manage unpair --device x\n' },
    ]),
    [
      {
        path: 'scripts/e.sh',
        line: 2,
        id: 'devicectl-unpair',
        reason: 'unpairs a physical device',
      },
    ],
  );
});
