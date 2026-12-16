import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';

// The app switcher must show the real app screen. Entering the background or
// opening the switcher may change protection flags, but nothing may cover,
// hide, fade, or replace the window content. UIKit cannot run on the host, so
// this guards the shipping scene lifecycle sources directly.
const appDelegate = readFileSync('apps/mobile/ios/OrotMobile/AppDelegate.swift', 'utf8');
const sceneDelegate = appDelegate.slice(appDelegate.indexOf('class SceneDelegate'));
const presentationChange =
  /addSubview|insertSubview|bringSubviewToFront|removeFromSuperview|isHidden\s*=|\.alpha\s*=|layer\.opacity|rootViewController\s*=|makeKeyAndVisible|resignKey|overrideUserInterfaceStyle\s*=|conceal|[Cc]over\b|[Ss]hield/;

function body(source, signature) {
  const start = source.indexOf(signature);
  assert.ok(start >= 0, `missing ${signature}`);
  const open = source.indexOf('{', start);
  let depth = 0;
  for (let index = open; index < source.length; index += 1) {
    if (source[index] === '{') depth += 1;
    if (source[index] === '}') depth -= 1;
    if (depth === 0) return source.slice(open, index + 1);
  }
  assert.fail(`unterminated ${signature}`);
}

test('scene lifecycle callbacks never cover or hide the app screen', () => {
  for (const signature of [
    'func sceneWillResignActive(',
    'func sceneDidEnterBackground(',
    'func sceneDidBecomeActive(',
    'func sceneDidDisconnect(',
  ]) {
    assert.doesNotMatch(body(sceneDelegate, signature), presentationChange, signature);
  }
  assert.doesNotMatch(
    sceneDelegate,
    /func sceneWillEnterForeground\([^)]*\)\s*\{[^}]*(addSubview|isHidden)/,
  );
  for (const signature of [
    'func applicationProtectedDataWillBecomeUnavailable(',
    'func applicationProtectedDataDidBecomeAvailable(',
  ]) {
    assert.doesNotMatch(body(appDelegate, signature), presentationChange, signature);
  }
});

test('no native source covers, hides or detaches the window or root around resign or background', () => {
  const lifecycle =
    /willResignActiveNotification|didEnterBackgroundNotification|willDeactivateNotification|sceneWillResignActive|sceneDidEnterBackground/;
  // Covering, hiding, fading or detaching the window or the React root view.
  const windowCover =
    /window\??\.(addSubview|insertSubview|bringSubviewToFront)\(|window\??\.(isHidden|alpha)\s*=|rootViewController\??\.view(IfLoaded)?\??\.(isHidden\s*=|alpha\s*=|removeFromSuperview)/;
  for (const directory of ['apps/mobile/ios/OrotMobile', 'apps/mobile/ios/Navigation']) {
    for (const name of readdirSync(directory).filter((file) => /\.(swift|mm?)$/.test(file))) {
      const source = readFileSync(join(directory, name), 'utf8');
      if (!lifecycle.test(source)) continue;
      assert.doesNotMatch(
        source,
        windowCover,
        `${name} covers the window around a lifecycle change`,
      );
    }
  }
});

test('leaving can stop playback or an uncommitted start, never a running or paused recording', () => {
  const source = readFileSync('apps/mobile/ios/OrotMobile/RecordingModule.swift', 'utf8');
  const resign = body(source, 'forName: UIApplication.willResignActiveNotification');
  const background = body(source, 'forName: UIApplication.didEnterBackgroundNotification');
  assert.match(resign, /stopPlayback\(\)/);
  assert.match(background, /cancelPendingStart\(\)/);
  for (const callback of [resign, background]) {
    assert.doesNotMatch(
      callback,
      /recorder\b|\.pause\(|\.stop\(|\.record\(|releaseCaptureAudio|stopTimer|(?:pause|stop|start|finish|abandon|cancel|resume)(?:Recording|Capture)|status\s*=(?!=)/,
    );
  }
});

test('the window base color is the system canvas, not UIWindow default black', () => {
  assert.match(
    body(sceneDelegate, 'willConnectTo'),
    /window\.backgroundColor = \.systemBackground\n\s*self\.window = window/,
  );
});
