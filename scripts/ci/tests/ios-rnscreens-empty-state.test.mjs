import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, dirname, resolve } from 'node:path';
import test from 'node:test';

const appRequire = createRequire(resolve('apps/mobile/package.json'));
const screensPackagePath = appRequire.resolve('react-native-screens/package.json');
const screensRoot = dirname(screensPackagePath);
const screensManifest = JSON.parse(readFileSync(screensPackagePath, 'utf8'));
const screensPodspec = readFileSync(resolve(screensRoot, 'RNScreens.podspec'), 'utf8');
const androidStatePath =
  'common/cpp/react/renderer/components/rnscreens/RNSScreenStackHeaderSubviewState.cpp';
const androidStateSource = readFileSync(resolve(screensRoot, androidStatePath), 'utf8');
const categoryOnlySources = [
  'ios/utils/NSString+RNSUtility.mm',
  'ios/tabs/RCTConvert+RNSTabs.mm',
  'ios/utils/RCTSurfaceTouchHandler+RNSUtility.mm',
  'ios/utils/UINavigationBar+RNSUtility.mm',
  'ios/UIScrollView+RNScreens.mm',
  'ios/RCTImageComponentView+RNSScreenStackHeaderConfig.mm',
  'ios/tabs/extensions/RNSTabsHostComponentView+RNSImageLoader.mm',
  'ios/utils/UIView+RNSUtility.mm',
  'ios/UIWindow+RNScreens.mm',
];

// This implementation is Android-only; listing it in the iOS pod creates an empty archive member.
test('RNScreens excludes its Android-only state implementation from the iOS pod', () => {
  assert.equal(screensManifest.version, '4.27.0');
  assert.match(
    androidStateSource,
    /#ifdef ANDROID[\s\S]*RNSScreenStackHeaderSubviewState::getDynamic[\s\S]*#endif \/\/ ANDROID/,
  );
  assert.match(
    screensPodspec,
    /ss\.exclude_files\s*=\s*\[[\s\S]*?"common\/cpp\/react\/renderer\/components\/rnscreens\/RNSScreenStackHeaderSubviewState\.cpp"/,
  );
});

const screensPatch = readFileSync(
  resolve('vendor/patches/react-native-screens@4.27.0.patch'),
  'utf8',
);
const anchorDefinition =
  /__attribute__\(\(visibility\("hidden"\)\)\) void (RNScreensArchiveAnchor_\w+)\(void\) \{\}/g;
const anchorNameFor = (path) => `RNScreensArchiveAnchor_${basename(path, '.mm').replace('+', '')}`;
const definedAnchors = (source) => [...source.matchAll(anchorDefinition)].map((match) => match[1]);

test('category-only archive objects expose exactly one hidden libtool anchor', () => {
  for (const path of categoryOnlySources) {
    const source = readFileSync(resolve(screensRoot, path), 'utf8');

    assert.match(source, /@implementation\s+\w+\s*\(/, path);
    // A second copy is a redefinition error when the Objective-C++ file compiles.
    assert.deepEqual(definedAnchors(source), [anchorNameFor(path)], path);
    assert.ok(source.indexOf(anchorNameFor(path)) < source.indexOf('@implementation'), path);
  }
});

// End-of-file insertions match again after they are applied, so each anchor needs trailing context.
test('the screens patch adds each archive anchor once before its category implementation', () => {
  for (const path of categoryOnlySources) {
    const name = anchorNameFor(path);
    const hunk = screensPatch.split(/^diff --git /m).find((part) => part.startsWith(`a/${path} `));

    assert.ok(hunk, path);
    assert.equal(screensPatch.split(`void ${name}(void)`).length - 1, 1, path);
    assert.match(
      hunk,
      new RegExp(`\\+__attribute__[^\\n]* void ${name}\\(void\\) \\{\\}\\n\\+\\n @implementation `),
      path,
    );
  }
});
