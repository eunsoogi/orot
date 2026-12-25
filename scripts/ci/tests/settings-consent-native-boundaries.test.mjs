import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
const read = (file) => readFileSync(`apps/mobile/${file}`, 'utf8');

test('synthetic GPT-Live bridge is compiler gated and cannot select live transport for malformed opt-in', () => {
  const fixture = read('ios/OrotMobile/SettingsConsentRealtimeFixture.swift');
  assert.match(fixture, /^#if OROT_TESTS && targetEnvironment\(simulator\)/);
  for (const boundary of [
    '-OROT_TEST_HOST',
    'settings-provider-layout',
    'OROT_SETTINGS_CONSENT_BOUNDARIES',
    'test-settings-consent-',
    'UUID(uuidString:',
  ])
    assert.ok(fixture.includes(boundary), boundary);
  assert.ok(!fixture.includes('URLSession'));
  assert.ok(!fixture.includes('AVAudioEngine'));
  assert.ok(fixture.includes('permission: { $0(admitted) }'));
  const module = read('ios/OrotMobile/VoiceRealtimeModule.swift');
  assert.ok(
    module.indexOf('if SettingsConsentRealtimeFixture.requested') <
      module.indexOf('return RealtimeVoiceCall(systemCall:'),
  );
  assert.match(
    module,
    /#if OROT_TESTS && targetEnvironment\(simulator\)[\s\S]*settingsConsentSnapshot/,
  );
  const bridge = read('ios/OrotMobile/VoiceRealtimeModule.m');
  assert.match(
    bridge,
    /#if defined\(OROT_TESTS\) && TARGET_OS_SIMULATOR\s+RCT_EXTERN_METHOD\(settingsConsentSnapshot/,
  );
});

test('canonical queue test export remains inside the same simulator-only bridge boundary', () => {
  const bridge = read('ios/OrotMobile/VoiceRealtimeModule.m');
  const selector = 'RCT_EXTERN_METHOD(settingsConsentCanonicalQueueProbe';
  const guard = /#if defined\(OROT_TESTS\) && TARGET_OS_SIMULATOR\n([^#]+)\n#endif/u;
  const scoped = bridge.match(guard)?.[1];
  assert.ok(scoped?.includes(selector));
  assert.equal(bridge.split(selector).length, 2);
  const fixture = read('ios/OrotMobile/SettingsConsentCanonicalQueueProbe.swift');
  assert.match(fixture, /^#if OROT_TESTS && targetEnvironment\(simulator\)/u);
  assert.match(fixture, /SettingsConsentRealtimeFixture\.admitted/u);
  assert.match(fixture, /"OROT_SETTINGS_CONSENT_CANONICAL_QUEUE"\) == "synthetic"/u);
});

test('registered Live bridge journey observes headless consent from the app alert surface', () => {
  const probe = read('e2e/settingsConsentCanonicalQueueProbe.ts');
  const controls = read('e2e/NativeCanonicalQueueFixtureControls.tsx');
  const fixture = read('ios/OrotMobile/ComposedCanonicalOpenFixture.swift');
  const xctest = read('ios/OrotUITests/SettingsConsentUITests.swift');
  for (const scenario of ['open-headless-granted', 'open-headless-missing', 'open-headless-stale'])
    for (const source of [probe, fixture, xctest]) assert.ok(source.includes(scenario), scenario);
  assert.match(controls, /headlessCanonicalScenarios\.map/u);
  assert.match(fixture, /^#if OROT_TESTS && targetEnvironment\(simulator\)/u);
  assert.match(
    xctest,
    /let runHeadless =[\s\S]*XCTAssertEqual\(app\.alerts\.count, 0\)[\s\S]*self\.tap\(app, "settings-canonical-" \+ scenario\)[\s\S]*self\.wait\(on: openStatus\) \{\s*XCTAssertEqual\(app\.alerts\.count, 0\)\s*return UITestConditions\.text\(openStatus\) == scenario \+ "-" \+ outcome/u,
  );
  assert.match(xctest, /runHeadless\(scenario, "passed"\)/u);
  assert.match(
    xctest,
    /tap\(app, "settings-consent-native-revoke"\)[\s\S]*inspect\(app, expected: "renewal_required"\)[\s\S]*runHeadless\("open-headless-granted", "blocked"\)/u,
  );
});

test('registered journey retains original assertions and adds independent credential and bridge receipts', () => {
  const source = read('ios/OrotUITests/SettingsConsentUITests.swift');
  for (const value of [
    '선택한 ChatGPT 계정',
    'OpenAI API',
    'OpenAI Live API',
    'voice-model-gpt-live-1.1',
    'verifyNativeBoundaries(app)',
    'settings-boundary-replace',
    'settings-boundary-remove',
    'settings-boundary-open',
    'settings-boundary-revoke',
    'audioStops',
    'readyEvents',
    'audioStarts',
    'in-memory',
  ])
    assert.ok(source.includes(value), value);
  assert.equal(
    (source.match(/func testExplicitThreeTabGrantsAndRevocationSurviveProcessRestart\(/g) ?? [])
      .length,
    1,
  );
  const entry = read('e2e/SettingsConsentBoundaryEntry.tsx');
  assert.ok(
    entry.indexOf('consentFixtureIdentity(') <
      entry.indexOf('await openSettingsCredentialNativeFixture('),
  );
  assert.match(
    entry,
    /createRealtimeSettingsPermission\(\s*owner\.authorization\(\),\s*true,?\s*\)/,
  );
  assert.ok(entry.includes('nativeLiveVoice()'));
  assert.ok(!entry.includes('nativeRealtimeVoice()'));
  assert.ok(entry.includes('await stopping.current'));
  assert.ok(entry.includes('settingsConsentSnapshot(true)'));
});
