import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Runs shipping Swift members that UIKit keeps out of the host package: what a lock, a lost
// key window, a calendar change and revoked access do to shown schedule days, and which photo
// files the display and the meal lookup read. `native-return-hosts.mjs` starts it.

/** Everything from a marker to the end of the type that closes the file. */
function rest(source, begin) {
  const start = source.indexOf(begin);
  assert.ok(start >= 0, `missing marker: ${begin}`);
  assert.equal(source.split(begin).length, 2, `ambiguous marker: ${begin}`);
  return source.slice(start, source.lastIndexOf('}'));
}

export function runDisplayHosts({ build, ios, member, read }) {
  const view = read('Navigation/ScheduleTimelineView.swift');
  const activity = read('Navigation/ScheduleTimelineViewActivity.swift');
  const cells = read('Navigation/ScheduleTimelineViewCells.swift');
  const photos = read('OrotMobile/ConversationStoredPhotoModule.swift');
  const shipping = {
    observers: member(
      view,
      '        // A protected-data lock is not a deletion',
      '    required init?(coder',
    ).replace(/ {4}\}\s*$/, ''),
    lifecycle:
      member(view, '    var isCurrentWindow: Bool', '        if let pending, admits(pending)') +
      '    }\n' +
      rest(view, '    /// Ordinary inactivity never consumes') +
      member(activity, '    @objc func sceneSuspended(', '    @objc func initialTouch()'),
    tap: member(
      cells,
      '            guard timelineReadPermitted else {',
      '            guard ownsReceipts(presentation)',
    ),
    receipts: rest(
      read('OrotMobile/ScheduleTimelineRangeReader.swift'),
      '    func areScheduleTimelineSourceReceiptsCurrent(',
    ),
    storedPhoto: member(
      photos,
      '    func read(_ reply: String, session: String,',
      '    @objc(reconcile:',
    ),
    cleanPhotos: rest(
      read('OrotMobile/MealMenuRecognitionPhotoModule.swift'),
      '    static func cleanPhotos(',
    ),
  };
  const template = readFileSync('scripts/tests/NativeDisplayHostRegression.swift', 'utf8');
  const body = Object.entries(shipping).reduce((text, [name, source]) => {
    const marker = `// @@ ${name} @@\n`;
    assert.equal(text.split(marker).length, 2, `missing template marker: ${name}`);
    return text.replace(marker, () => source);
  }, template);
  const result = build(
    'DisplayProbe',
    [ios('Navigation/ScheduleTimelineReadAuthority.swift')],
    body,
  )();
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /native display failures 0 cases 12\b/);
  console.log(result.stdout.trim());
}
