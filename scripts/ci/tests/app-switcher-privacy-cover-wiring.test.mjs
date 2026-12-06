import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

// The cover policy is verified on the Swift host; this guards that the
// shipping SceneDelegate forwards every scene lifecycle callback to it and
// binds the cover to the scene's window, because UIKit glue cannot run there.
const source = readFileSync('apps/mobile/ios/OrotMobile/AppDelegate.swift', 'utf8');
const sceneDelegate = source.slice(source.indexOf('class SceneDelegate'));

function body(signature) {
  const start = sceneDelegate.indexOf(signature);
  assert.ok(start >= 0, `missing ${signature}`);
  const open = sceneDelegate.indexOf('{', start);
  let depth = 0;
  for (let index = open; index < sceneDelegate.length; index += 1) {
    if (sceneDelegate[index] === '{') depth += 1;
    if (sceneDelegate[index] === '}') depth -= 1;
    if (depth === 0) return sceneDelegate.slice(open, index + 1);
  }
  assert.fail(`unterminated ${signature}`);
}

test('every scene lifecycle callback drives the app switcher privacy cover', () => {
  for (const [signature, event] of [
    ['func sceneWillResignActive(', '.willResignActive'],
    ['func sceneDidEnterBackground(', '.didEnterBackground'],
    ['func sceneWillEnterForeground(', '.willEnterForeground'],
    ['func sceneDidBecomeActive(', '.didBecomeActive'],
    ['func sceneDidDisconnect(', '.didDisconnect'],
  ]) {
    assert.equal(
      body(signature).split(`privacyCover.apply(${event})`).length,
      2,
      `${signature} must apply ${event} exactly once`,
    );
  }
  // Activation reveals the screen before any other foreground work runs.
  assert.match(
    body('func sceneDidBecomeActive('),
    /^\{\s*(\/\/[^\n]*\n\s*)*privacyCover\.apply\(\.didBecomeActive\)/,
  );
  assert.match(
    body('func scene(\n        _ scene: UIScene,\n        willConnectTo'),
    /appDelegate\.window = window\n\s*privacyCover\.attach\(to: window\)/,
  );
});
