import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = (path) => readFileSync(new URL('../../../' + path, import.meta.url), 'utf8');

test('UIKit paints the shared destructive visual caption without replacing the accessible label', () => {
  const source = read('apps/mobile/ios/Navigation/NavigationGlassViewManager.m');
  const title = /NSString \*title = destructive \? descriptor\[@"caption"\] : label;/;
  assert.match(source, title);
  assert.match(source, /contextualActionWithStyle:[\s\S]*?title:title\s+handler:/);
  assert.match(source, /if \(destructive\)\s+action\.accessibilityLabel = label;/);
  assert.match(source, /SharedTrailingSwipeConfiguration\(actions, NO\)/);
});

test('native History and RN shared actions use the same localized short deletion wording', () => {
  const history = read('apps/mobile/ios/Navigation/ConversationHistoryView.swift');
  assert.match(history, /title: NSLocalizedString\("action\.delete"/);
  assert.match(
    read('apps/mobile/ios/OrotMobile/NativeInterfaceCopy.strings'),
    /<key>action\.delete<\/key>\s*<string>삭제<\/string>/,
  );
  assert.match(
    read('apps/mobile/src/layout/SwipeActionIconTiles.tsx'),
    /t\('ragConversation\.history\.deleteAction'\)/,
  );
});

test('only a painted icon-only tile hides the visual caption and both actions keep their spoken labels', () => {
  const source = read('apps/mobile/ios/Navigation/NavigationGlassViewManager.m');
  const artwork = read('apps/mobile/ios/Navigation/MaterialSwipeActionArtwork.h');
  assert.match(
    source,
    /action\.backgroundColor = UIColor\.systemBlueColor;\s+OrotApplyMaterialSwipeArtwork\(/,
  );
  assert.match(artwork, /BOOL iconOnly = \[descriptor\[@"iconOnly"\] boolValue\];/);
  assert.match(
    artwork,
    /if \(artwork\) \{\s+if \(iconOnly\) \{\s+action\.title = nil;\s+action\.accessibilityLabel = descriptor\[@"label"\];/,
  );
  assert.match(artwork, /destructive \? UIColor\.systemRedColor : UIColor\.systemBlueColor/);
  assert.match(
    artwork,
    /action\.image = artwork;\s+action\.backgroundColor = UIColor\.clearColor;/,
  );
});
