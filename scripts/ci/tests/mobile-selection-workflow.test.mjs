import assert from 'node:assert/strict';
import test from 'node:test';
import { selectIosCompile } from '../ios-compile-selection.mjs';
import { selectChecksForEvent } from '../select-changed-paths.mjs';

test('a daily run and a run started by hand select the complete suite and a real compile', () => {
  for (const event of ['schedule', 'workflow_dispatch']) {
    assert.equal(selectChecksForEvent(event, {}).unit_tests, true);
    assert.equal(selectIosCompile(event, {}).compile, true);
  }
});
