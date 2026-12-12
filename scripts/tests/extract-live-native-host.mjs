import { readFileSync, writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';

// Compile the shipping Live admission and receipt types against a socket double,
// never a copied algorithm. The adjacent markers fail closed if production moves.
function sliceBetween(source, start, end) {
  assert.equal(source.split(start).length, 2);
  assert.equal(source.split(end).length, 2);
  assert.ok(source.indexOf(start) < source.indexOf(end));
  return source.split(start)[1].split(end)[0];
}

const nativeRoot = 'apps/mobile/ios/OrotMobile';

// The admission port lives beside RealtimeVoiceCall and RealtimeVoiceSocket
// extensions; take only the struct, not the call or socket implementation.
const admissionMarker =
  '/// Internal policy port, supplied only for a current explicit Settings grant.';
const admission = sliceBetween(
  readFileSync(`${nativeRoot}/RealtimeVoiceCallEvents.swift`, 'utf8'),
  admissionMarker,
  '\nextension RealtimeVoiceSocket {\n',
);
assert.ok(admission.includes('\nstruct LiveResponsesAdmission {\n'));

// The receipt digest is the file's last declaration; leave the URLSession endpoint out.
const frame = readFileSync(`${nativeRoot}/RealtimeVoiceSocketFrame.swift`, 'utf8');
const receiptMarker =
  '/// Keep only a digest of each completed tool event, not its model arguments.\n';
assert.equal(frame.split(receiptMarker).length, 2);
const receipt = frame.split(receiptMarker)[1];
assert.ok(receipt.startsWith('enum ManagedToolEventReceipt: Equatable {'));

// Source pins: keep the pins, serial ledger and transport extensions; drop only the
// RealtimeVoiceCall extensions, whose call implementation stays out of the host.
const callExtension = '\nextension RealtimeVoiceCall {\n';
const pinParts = readFileSync(`${nativeRoot}/LiveCommonV3SourcePins.swift`, 'utf8').split(
  callExtension,
);
assert.equal(pinParts.length, 4);
const pins = pinParts
  .map((part, index) => {
    if (index === 0) return part;
    const close = part.indexOf('\n}\n');
    assert.ok(close > 0);
    return part.slice(close + 3);
  })
  .join('\n');
assert.ok(pins.includes('final class LiveCommonV3SourcePins'));
assert.ok(pins.includes('struct LiveV3SerialTransitions'));
assert.ok(!pins.includes('RealtimeVoiceCall'));
writeFileSync(process.argv[3], pins);

writeFileSync(
  process.argv[2],
  `import CryptoKit\nimport Foundation\n\n${admissionMarker}${admission}\n${receiptMarker}${receipt}`,
);
