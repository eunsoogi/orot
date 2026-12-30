import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { stripTypeScriptTypes } from 'node:module';

const receiptSource = readFileSync('apps/mobile/e2e/classificationLayoutReceipt.tsx', 'utf8');
const pureSource = receiptSource.slice(
  receiptSource.indexOf('export function classificationLayoutFields'),
  receiptSource.indexOf('/** Explicit taps'),
);
const { classificationLayoutFields } = await import(
  'data:text/javascript;base64,' + Buffer.from(stripTypeScriptTypes(pureSource)).toString('base64')
);
test('receipt preserves actual native dimensions and category but discards unrelated payload', () => {
  const result = classificationLayoutFields({
    windowGeometry: {
      windowBounds: { x: 0, y: 0, width: 429, height: 647, privateText: 'secret' },
      safeAreaInsets: { top: 57, right: 0, bottom: 34, left: 0 },
      sampleStartedAtMs: 101,
      sampleEndedAtMs: 102,
      dockControls: {
        contentSizeCategory: 'UICTContentSizeCategoryAccessibilityXXXL',
        visibleKeyWindowCount: 1,
        windowID: 'view-12',
        sceneID: 'view-9',
        windowFrameInScreen: { x: 0, y: 0, width: 429, height: 647 },
        controls: ['private'],
      },
      transcript: 'private',
    },
  });
  assert.equal(result.windowBounds.width, 429);
  assert.equal(result.contentSizeCategory, 'UICTContentSizeCategoryAccessibilityXXXL');
  assert.equal(result.safeAreaInsets.bottom, 34);
  assert.equal(result.sampleStartedAtMs, 101);
  assert.equal(result.windowID, 'view-12');
  assert.equal(result.sceneID, 'view-9');
  assert.ok(!JSON.stringify(result).includes('private'));
});
test('missing observations remain missing, never assumed Duo or XXXL', () => {
  assert.equal(classificationLayoutFields(undefined).contentSizeCategory, null);
  assert.deepEqual(classificationLayoutFields({}).windowBounds, {});
  const missing = classificationLayoutFields({
    windowGeometry: { dockControls: { windowID: 'view-0', sceneID: 'private label' } },
  });
  assert.equal(missing.windowID, null);
  assert.equal(missing.sceneID, null);
  assert.deepEqual(
    classificationLayoutFields({
      windowGeometry: { windowBounds: { width: Infinity, height: '647' } },
    }).windowBounds,
    {},
  );
});
