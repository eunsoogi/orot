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
  const view = native('OrotMobile/MedicalDocumentThumbnailView.swift');
  const port = native('OrotMobile/MedicalDocumentThumbnailReadPort.swift');
  expect(view + port).not.toMatch(/didResignKeyNotification/);
  // Lock applies to every reader. Only the originating window can wake an
  // unfinished open when key focus returns after the app became active.
  expect(port).toContain(
    '(UIApplication.protectedDataWillBecomeUnavailableNotification, nil, lostRead)',
  );
  expect(port).toContain(
    '(UIApplication.protectedDataDidBecomeAvailableNotification, nil, becameReadable)',
  );
  expect(port).toContain(
    '(UIWindow.didBecomeKeyNotification, window, retryPending)',
  );
  expect(port).toContain('addObserver(forName: event, object: owner,');
  expect(view).toMatch(
    /lostRead: [^}]*cancelUnpaintedThumbnail\(\)[^}]*viewer\.suspendPending\(\)/,
  );
  expect(view).toMatch(/retryPending: [^}]*evaluate\(\)/);
  // Lock withdraws only pending work. The already-painted row keeps its image.
  const cancel = view.slice(
    view.indexOf('private func cancelUnpaintedThumbnail()'),
    view.indexOf('private func observeViewport()'),
  );
  expect(cancel).toMatch(
    /guard displayed == nil, work != nil else \{ return \}/,
  );
  expect(cancel).toMatch(/demand\?\.retire\(\)/);
  expect(cancel).not.toMatch(/displayed = nil|view\.image|retireOwner/);
  // Pending native file opens cannot read during lock; terminal source loss still clears.
  expect(port).toMatch(/isProtectedDataAvailable && source\.current\(\)/);
  expect(port).toMatch(/UIScene\.didDisconnectNotification/);
  expect(port).toMatch(/ConversationNativeSceneOwnership\.windowReplaced/);
  expect(view).toMatch(/observeRetirement[\s\S]*?retireOwner\(\)\s*retire\(\)/);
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
  // Revoked access is reported distinctly so the tapped rows are withdrawn.
  expect(receipts).toMatch(
    /guard EventKitCalendarSnapshot\.currentAccess\(\) == "fullAccess" else \{\s*resolve\("denied"\)/,
  );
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
  expect(port).toMatch(/guard let value else \{ return \.failed \}/);
  expect(view).toMatch(
    /presentationPhaseChanged[\s\S]*?cancelUnpaintedThumbnail\(\)/,
  );
  expect(view).toMatch(/case \.interrupted:[\s\S]*?attempted = false/);
  // A late interrupted reply after activation retries at once.
  expect(view).toMatch(
    /case \.interrupted:[\s\S]*?attempted = false\s*evaluate\(\)\s*return/,
  );
  expect(view).toMatch(
    /case \.failed:\s*onPreviewState\?\(\["available": false\]\)\s*return/,
  );
});

test('an automatic schedule return asks no permission sample', () => {
  const view = native('Navigation/ScheduleTimelineView.swift');
  const activity = native('Navigation/ScheduleTimelineViewActivity.swift');
  const install = view.slice(
    view.indexOf('func installPendingIfCurrent()'),
    view.indexOf(
      'ensureDataSource()',
      view.indexOf('func installPendingIfCurrent()'),
    ),
  );
  expect(install).not.toMatch(/timelineReadPermitted|admits\(/);
  expect(install).toMatch(/ownsReceipts\(presentation\)/);
  const ensure = activity.slice(activity.indexOf('func ensureDataSource()'));
  // Only issuing a new owner samples access.
  expect(ensure).toMatch(
    /if sourceOwner == nil \{[^}]*guard timelineReadPermitted else \{ return \}/,
  );
  expect(ensure.slice(0, ensure.indexOf('if sourceOwner == nil'))).not.toMatch(
    /timelineReadPermitted/,
  );
});

test('a real read under revoked access clears schedule rows', () => {
  const cells = native('Navigation/ScheduleTimelineViewCells.swift');
  // An explicit tap is a real read: denied access retires the rows.
  expect(cells).toMatch(
    /guard timelineReadPermitted else \{\s*retireDataSource\(\)\s*return\s*\}/,
  );
  const activity = native('Navigation/ScheduleTimelineViewActivity.swift');
  // A store-change reread retires first and reissues only under full access.
  expect(activity).toMatch(
    /func nativeSourceChanged\(\) \{\s*retireDataSource\(\)\s*ensureDataSource\(\)/,
  );
  // No activation-time permission comparison anywhere.
  const module = native('OrotMobile/EventKitCalendarModule.swift');
  expect(module).not.toMatch(/didBecomeActiveNotification/);
});
