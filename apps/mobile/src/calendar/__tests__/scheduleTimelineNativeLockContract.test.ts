// The app's TS target is React Native; these narrow declarations describe Jest's host-only readback.
declare const __dirname: string;
const { readFileSync } = require('node:fs') as {
  readFileSync(path: string, encoding: 'utf8'): string;
};
const { join } = require('node:path') as { join(...parts: string[]): string };

// UIKit views cannot run in Jest or the macOS Swift host package. These checks
// pin the shipping native sources: a protected-data lock is not a deletion, so
// no lock observer may retire painted schedule days, the session number or a
// displayed thumbnail, and a temporary key-window loss keeps the owner.
const native = (path: string) =>
  readFileSync(join(__dirname, '../../../ios', path), 'utf8');

test('the schedule timeline view has no protected-data lock retirement', () => {
  const view =
    native('Navigation/ScheduleTimelineView.swift') +
    native('Navigation/ScheduleTimelineViewActivity.swift');
  expect(view).not.toMatch(/protectedDataWillBecomeUnavailable/);
  expect(view).not.toMatch(/protectedDataDidBecomeAvailable/);
  expect(view).not.toMatch(/isProtectedDataAvailable/);
  expect(view).not.toMatch(/protectionLost|protectionPending/);
  // Scene inactivity and key loss only park; real calendar changes still retire.
  expect(view).toMatch(/windowResignedKey[\s\S]*?park\(\)/);
  expect(view).toMatch(
    /func nativeSourceChanged\(\) \{\s*retireDataSource\(\)/,
  );
  expect(view).toMatch(/currentAccess\(\) == "fullAccess"/);
});

test('a displayed medical document thumbnail survives lock and key-window loss', () => {
  const thumbnail =
    native('OrotMobile/MedicalDocumentThumbnailView.swift') +
    native('OrotMobile/MedicalDocumentThumbnailReadPort.swift');
  expect(thumbnail).not.toMatch(/isProtectedDataAvailable/);
  expect(thumbnail).not.toMatch(/protectedDataWillBecomeUnavailable/);
  expect(thumbnail).not.toMatch(/didResignKeyNotification/);
  // Scene disconnect and window replacement remain permanent losses.
  expect(thumbnail).toMatch(/UIScene\.didDisconnectNotification/);
  expect(thumbnail).toMatch(/ConversationNativeSceneOwnership\.windowReplaced/);
  // A real file replacement still retires the displayed image.
  expect(thumbnail).toMatch(/observeRetirement/);
});

test('opening a prepared schedule detail is not refused by app protection', () => {
  const reader = native('OrotMobile/ScheduleTimelineRangeReader.swift');
  const receipts = reader.slice(
    reader.indexOf('func areScheduleTimelineSourceReceiptsCurrent'),
  );
  expect(receipts).not.toMatch(/isProtectedDataAvailable/);
  // Calendar access and the prepared receipts still decide.
  expect(receipts).toMatch(/currentAccess\(\) == "fullAccess"/);
  expect(receipts).toMatch(/receiptsCurrent\(owner: sourceOwner/);
});

test('a stored conversation photo display read has no app-state guards', () => {
  const module = native('OrotMobile/ConversationStoredPhotoModule.swift');
  const read = module.slice(
    module.indexOf('@objc(read:session:resolver:rejecter:)'),
    module.indexOf('@objc(reconcile:resolver:rejecter:)'),
  );
  expect(read).not.toMatch(/perform\(/);
  expect(read).not.toMatch(/isProtectedDataAvailable|applicationState/);
  expect(read).toMatch(/\.read\(reply: reply, session: session\)/);
  // The save path keeps its write guards.
  expect(module).toMatch(/perform\(resolve, saving:/);
});

test('a first thumbnail read cancelled by deactivation is retried', () => {
  const port = native('OrotMobile/MedicalDocumentThumbnailReadPort.swift');
  const view = native('OrotMobile/MedicalDocumentThumbnailView.swift');
  expect(port).toMatch(/case interrupted/);
  expect(port).toMatch(/guard let thumbnail else \{ return \.failed \}/);
  expect(view).toMatch(/case \.interrupted:[\s\S]*?attempted = false/);
  expect(view).toMatch(/case \.failed:\s*return/);
});
