import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { classifyPath } from '../../quality/inventory.mjs';

const ios = new URL('../../../apps/mobile/ios/', import.meta.url);
const pbx = readFileSync(new URL('OrotMobile.xcodeproj/project.pbxproj', ios), 'utf8');
const phase = pbx.match(
  /\/\* Bundle React Native code and images \*\/ = \{([\s\S]*?)\n\t\t\};/,
)?.[1];

function bundleOutputs(configuration) {
  const fileList = phase.match(/outputFileListPaths = \(\s*"\$\(SRCROOT\)\/([^"]+)"/)?.[1];
  assert.ok(fileList, 'The actual application bundle phase must declare an output file list');
  const resolved = fileList.replace('$(CONFIGURATION)', configuration);
  return readFileSync(new URL(resolved, ios), 'utf8')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'));
}

test('Release declares the actual React Native JS bundle in the signed app resource folder', () => {
  assert.deepEqual(bundleOutputs('Release'), [
    '$(CONFIGURATION_BUILD_DIR)/$(UNLOCALIZED_RESOURCES_FOLDER_PATH)/main.jsbundle',
  ]);
  assert.match(phase, /react-native-xcode\.sh/);
  assert.match(phase, /alwaysOutOfDate = 1/);
});

test('Debug retains Metro as the default without promising a skipped output', () => {
  assert.deepEqual(bundleOutputs('Debug'), []);
});

test('Xcode file lists participate in the maintained repository inventory', () => {
  for (const configuration of ['Debug', 'Release']) {
    const path = `apps/mobile/ios/react-native-bundle-${configuration}-outputs.xcfilelist`;
    const entry = classifyPath(path);
    assert.equal(entry.kind, 'metadata');
    assert.equal(entry.suffix, '.xcfilelist');
  }
});
