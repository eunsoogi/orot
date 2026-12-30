import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';

// Development and verification code does not take or record pictures of the screen, also not for
// manual use. This scan names the calls that do. The camera, photo, recording and voice features of
// the app use other APIs, and drawing or decoding an image of the app itself is not a capture.
const scanned =
  /^(?:apps|packages|scripts|\.github)\/.+\.(?:swift|mm?|h|[cm]?[jt]sx?|sh|py|ya?ml)$/;
// The scan and its test have to name what they look for.
const scan =
  /^scripts\/ci\/tests\/(?:support\/screen-capture-code|screen-capture-code\.test)\.mjs$/;

const captures = [
  // XCTest: a capture of the screen, an application or one element, and a picture attachment.
  /\bXCUIScreen\b/g,
  /\bXCUIScreenshot\b/g,
  /\.screenshot\s*\(/g,
  /\bXCTAttachment\s*\(\s*(?:screenshot|image)\s*:/g,
  /\bXCTAttachment\s*\([^;{}\n]*(?:\.pngData|\.jpegData|public\.(?:png|jpeg|heic|image|mpeg-4|movie)|com\.apple\.quicktime-movie|UTType\.(?:png|jpeg|heic|image|movie|mpeg4Movie|quickTimeMovie))/g,
  /\battachmentWith(?:Screenshot|Image)\s*:/g,
  // UIKit and AppKit: a whole window drawn into an image.
  /\bdrawHierarchy\s*\(/g,
  /\bdrawViewHierarchyInRect\s*:/g,
  /\b\w*[wW]indow[?!]?\.layer\.render\s*\(/g,
  /\bcacheDisplay\s*\(/g,
  // System recorders.
  /\b(?:RPScreenRecorder|RPSystemBroadcast\w*|SCStream|SCScreenshotManager|AVCaptureScreenInput)\b/g,
  /\bCG(?:WindowListCreateImage|DisplayCreateImage)\w*/g,
  // Command line tools, as a shell line or an argument list.
  /\bsimctl\s+io\b[^\n]*\b(?:screenshot|recordVideo)\b/g,
  /['"]io['"]\s*,[^;]{0,200}?['"](?:screenshot|recordVideo)['"]/g,
  /\bscreencapture\b/g,
  /\bdevicectl\b[^\n]*\bscreenshot\b/g,
  // JavaScript drivers.
  /\b(?:takeScreenshot|captureScreen|captureRef|startScreenRecording|toMatchImageSnapshot)\s*\(/g,
  /\brecordVideo\s*:/g,
];
// A workflow has no reason to keep pictures of a test run.
const uploads = [/^\s*[^#\n]*\*\.(?:png|jpe?g|heic|mov|mp4)\b/gm];

// Only a picture of the screen gives a UI test text to recognize. The app reads the user's own documents.
const uiTest = /^apps\/mobile\/ios\/OrotUITests\//;
const textRecognition = [
  /\bimport\s+Vision(?:Kit)?\b/g,
  /\b(?:VN\w+|Recognize(?:Text|Documents))Request\b/g,
  /\bCIDetectorTypeText\b/g,
];

/** How many captures this source holds. */
export function screenCaptures(path, source) {
  const rules = [
    ...captures,
    ...(path.startsWith('.github/') ? uploads : []),
    ...(uiTest.test(path) ? textRecognition : []),
  ];
  return rules.reduce((count, rule) => count + (source.match(rule)?.length ?? 0), 0);
}

/**
 * Xcode takes pictures of UI tests on its own and keeps them for a failed test. Return each test action
 * or test plan that does not turn this off.
 */
export function automaticCaptures(path, source) {
  if (path.endsWith('.xctestplan'))
    return /"systemAttachmentLifetime"\s*:\s*"keepNever"/.test(source) ? [] : [path];
  return [...source.matchAll(/<TestAction\b([^>]*)>([\s\S]*?)<\/TestAction>/g)]
    .filter(([, , body]) => body.includes('<TestableReference'))
    .filter(([, attributes]) => !/\bsystemAttachmentLifetime\s*=\s*"keepNever"/.test(attributes))
    .map(() => path);
}

const currentFiles = () =>
  execFileSync('git', ['ls-files', '-co', '--exclude-standard', '-z'], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  })
    .split('\0')
    .filter((path) => path && existsSync(path))
    .sort();

/** Every current file with a capture, in path order. */
export function screenCaptureInventory() {
  return Object.fromEntries(
    currentFiles()
      .filter((path) => scanned.test(path) && !scan.test(path))
      .map((path) => [path, screenCaptures(path, readFileSync(path, 'utf8'))])
      .filter(([, count]) => count > 0),
  );
}

export function automaticCaptureInventory() {
  return currentFiles()
    .filter((path) => /\.(?:xcscheme|xctestplan)$/.test(path))
    .flatMap((path) => automaticCaptures(path, readFileSync(path, 'utf8')));
}
