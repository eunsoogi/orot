import assert from 'node:assert/strict';
import test from 'node:test';
import { classifyPath } from '../../quality/inventory.mjs';

test('Xcode file lists participate in the maintained repository inventory', () => {
  for (const configuration of ['Debug', 'Release']) {
    const path = `apps/mobile/ios/react-native-bundle-${configuration}-outputs.xcfilelist`;
    const entry = classifyPath(path);
    assert.equal(entry.kind, 'metadata');
    assert.equal(entry.suffix, '.xcfilelist');
  }
});
