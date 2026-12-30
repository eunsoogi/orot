import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  automaticCaptureInventory,
  automaticCaptures,
  screenCaptureInventory,
  screenCaptures,
} from './support/screen-capture-code.mjs';

const uiTests = 'apps/mobile/ios/OrotUITests/';

// Functional assertions that read pixels in memory and keep no picture. State, accessibility and geometry
// cannot show that the text or the photo was really painted, so #5032 lists them for a decision instead of
// weakening them. This list only shrinks: do not add a file or raise a number.
const undecidedPixelAssertions = {
  [`${uiTests}ConversationSentPhotoRestoreUITests.swift`]: 1,
  [`${uiTests}RenderedTextUITestConditions.swift`]: 2,
  [`${uiTests}SavedDocumentGalleryRotationUITests.swift`]: 1,
  [`${uiTests}VisitQuestionConsentUITests.swift`]: 1,
};

test('no code captures or records the screen, apart from the undecided pixel assertions', () => {
  assert.deepEqual(screenCaptureInventory(), undecidedPixelAssertions);
});

test('an undecided pixel assertion does not keep its picture', () => {
  for (const path of Object.keys(undecidedPixelAssertions))
    assert.doesNotMatch(
      readFileSync(path, 'utf8'),
      /XCTAttachment\s*\(\s*(?:screenshot|image)\s*:/,
    );
});

test('every test action turns the automatic pictures of Xcode off', () => {
  assert.deepEqual(automaticCaptureInventory(), []);
});

test('a new capture, recording or picture attachment is found', () => {
  for (const [path, code] of [
    ['a.swift', 'let screen = XCUIScreen.main'],
    ['a.swift', 'let picture = app.screenshot()'],
    ['a.swift', 'let picture = app.windows.firstMatch.screenshot().image'],
    ['a.swift', 'func keep(_ value: XCUIScreenshot) {}'],
    ['a.swift', 'add(XCTAttachment(screenshot: saved))'],
    ['a.swift', 'add(XCTAttachment(\n    image: picture))'],
    ['a.swift', 'XCTAttachment(data: data, uniformTypeIdentifier: "public.png")'],
    ['a.swift', 'XCTAttachment(data: data, uniformTypeIdentifier: UTType.mpeg4Movie.identifier)'],
    ['a.swift', 'XCTAttachment(data: picture.pngData()!)'],
    ['a.m', '[XCTAttachment attachmentWithScreenshot:value]'],
    ['a.swift', 'window.drawHierarchy(in: bounds, afterScreenUpdates: false)'],
    ['a.m', '[view drawViewHierarchyInRect:bounds afterScreenUpdates:NO]'],
    ['a.swift', 'keyWindow?.layer.render(in: context)'],
    ['a.swift', 'RPScreenRecorder.shared().startRecording()'],
    ['a.sh', 'xcrun simctl io "$UDID" screenshot out.png'],
    ['a.sh', 'xcrun simctl io booted recordVideo out.mov'],
    ['a.sh', 'screencapture -x out.png'],
    ['a.mjs', "run([\n  'io',\n  owner.udid,\n  'screenshot',\n  path,\n]);"],
    ['a.mjs', "run('xcrun', ['simctl', 'io', udid, 'recordVideo', path])"],
    ['a.js', "await device.takeScreenshot('home')"],
    ['a.js', "const options = { recordVideo: { dir: 'videos' } };"],
  ])
    assert.ok(screenCaptures(`apps/mobile/ios/${path}`, code) > 0, code);
  const upload = '          artifacts/ios-focus/*.png\n';
  assert.equal(screenCaptures('.github/actions/run/action.yml', upload), 1);
});

test('text receipts and the camera, photo, recording and voice features are not captures', () => {
  for (const code of [
    'XCTAttachment(string: app.debugDescription)',
    'XCTAttachment(data: data, uniformTypeIdentifier: "public.json")',
    'let session = AVCaptureSession()',
    'output.capturePhoto(with: settings, delegate: self)',
    'picker.sourceType = .camera',
    'let recorder = try AVAudioRecorder(url: url, settings: settings)',
    'engine.inputNode.installTap(onBus: 0, bufferSize: 1024, format: format, block: tap)',
    'options.predicate = excluding(PHAssetMediaSubtype.photoScreenshot.rawValue)',
    'let data = image.jpegData(compressionQuality: 0.8)',
    'UIGraphicsImageRenderer(size: size).image { source.layer.render(in: $0.cgContext) }',
    'outgoing = [view snapshotViewAfterScreenUpdates:NO];',
  ])
    assert.equal(screenCaptures('apps/mobile/ios/OrotMobile/Feature.swift', code), 0, code);
  // The real sources of those features, so that the examples above cannot drift away from them.
  for (const [name, api] of [
    ['MealPhotoCapture', /UIImagePickerController|AVCaptureSession/],
    ['MedicalDocumentPhotoPicker', /PHPicker/],
    ['RecordingModule', /AVAudioRecorder|AVAudioEngine/],
    ['VoiceDuplexAudioEngine', /AVAudioEngine/],
  ]) {
    const path = `apps/mobile/ios/OrotMobile/${name}.swift`;
    const source = readFileSync(path, 'utf8');
    assert.match(source, api);
    assert.equal(screenCaptures(path, source), 0, path);
  }
});

test('a scheme or a test plan that leaves the automatic pictures on is found', () => {
  const scheme = (attributes, body) =>
    `<TestAction buildConfiguration = "Release"${attributes}>${body}</TestAction>`;
  const tests = '<Testables><TestableReference skipped = "NO"></TestableReference></Testables>';
  const off = ' systemAttachmentLifetime = "keepNever"';
  assert.equal(automaticCaptures('a.xcscheme', scheme('', tests)).length, 1);
  assert.equal(
    automaticCaptures('a.xcscheme', scheme(off.replace('keepNever', 'keepAlways'), tests)).length,
    1,
  );
  assert.equal(automaticCaptures('a.xcscheme', scheme(off, tests)).length, 0);
  assert.equal(automaticCaptures('a.xcscheme', scheme('', '')).length, 0);
  assert.equal(automaticCaptures('a.xctestplan', '{"defaultOptions":{}}').length, 1);
  assert.equal(
    automaticCaptures('a.xctestplan', '{"systemAttachmentLifetime" : "keepNever"}').length,
    0,
  );
});
