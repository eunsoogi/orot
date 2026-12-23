import { readFileSync, writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';

// Compile the shipping voice call, tool bridge and socket queue for the host. Only
// two things change: the React module stays out, and the networkless socket task,
// which the app admits in Simulator tests alone, is also admitted here.
const nativeRoot = 'apps/mobile/ios/OrotMobile';
const [frameOutput, bridgeOutput] = process.argv.slice(2);

const simulatorOnly = '#if OROT_TESTS && targetEnvironment(simulator)';
const frame = readFileSync(`${nativeRoot}/RealtimeVoiceSocketFrame.swift`, 'utf8');
assert.equal(frame.split(simulatorOnly).length, 5);
writeFileSync(frameOutput, frame.replaceAll(simulatorOnly, '#if OROT_TESTS'));

// Drop each React module extension by its closing brace; the markers fail closed.
const moduleExtension = 'extension VoiceRealtimeModule {\n';
const source = readFileSync(`${nativeRoot}/VoiceRealtimeCommonV3Bridge.swift`, 'utf8');
const parts = source.replace('import React\n', '').split(moduleExtension);
assert.equal(parts.length, 3);
const bridge = parts
  .map((part, index) => {
    if (index === 0) return part;
    const close = part.indexOf('\n}\n');
    assert.ok(close > 0);
    return part.slice(close + 3);
  })
  .join('');
assert.ok(bridge.includes('func ownsManagedV3('));
assert.ok(bridge.includes('static func resultFrames('));
assert.ok(!bridge.includes('@objc'));
writeFileSync(bridgeOutput, bridge);
