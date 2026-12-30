import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  dietDayPhotoJourney,
  prepareDietDayPhotoFixture,
  verifyDietDayPhotoReceipt,
} from '../diet-day-photo-fixture.mjs';
import { iosAcceptanceDiagnosticTests } from '../ios-acceptance-diagnostic-inventory.mjs';

test('only a single explicit owned Core selection seeds four distinct actual synthetic PNG assets', (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'diet-photo-fixture-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const owner = { udid: 'synthetic-owned' };
  const calls = [];
  const verify = (current, profile) => {
    assert.equal(current, owner);
    assert.equal(profile, 'core');
    return { state: 'Booted' };
  };
  const run = (args) => calls.push(args);
  const results = join(folder, 'test.xcresult');
  const options = { explicitSelection: true, fixtureSession: false };
  for (const [profile, selection, changed] of [
    ['duo', [dietDayPhotoJourney], options],
    ['core', [dietDayPhotoJourney, 'unrelated'], options],
    ['core', [dietDayPhotoJourney], { ...options, fixtureSession: true }],
    ['core', [dietDayPhotoJourney], { ...options, explicitSelection: false }],
  ])
    assert.throws(() =>
      prepareDietDayPhotoFixture(profile, owner, selection, results, changed, verify, run),
    );
  assert.equal(calls.length, 0);
  assert.equal(
    prepareDietDayPhotoFixture('core', owner, ['unrelated'], results, options, verify, run),
    false,
  );
  assert.equal(
    prepareDietDayPhotoFixture('core', owner, [dietDayPhotoJourney], results, options, verify, run),
    true,
  );
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].slice(0, 2), ['addmedia', owner.udid]);
  assert.equal(calls[0].length, 6);
  const seed = JSON.parse(readFileSync(results + '.diet-photo-assets/seed.json', 'utf8'));
  assert.equal(seed.udid, owner.udid);
  assert.equal(new Set(seed.hashes).size, 4);
  for (const file of calls[0].slice(2))
    assert.equal(readFileSync(file).subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  assert.ok(iosAcceptanceDiagnosticTests.includes(dietDayPhotoJourney));
});

test('duplicate images and unavailable or lost boot ownership fail before addmedia', (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'diet-failure-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const owner = { udid: 'synthetic-owned' };
  const options = { explicitSelection: true, fixtureSession: false };
  const noRun = () => assert.fail('Unowned or invalid assets must not be imported');
  assert.throws(() =>
    prepareDietDayPhotoFixture(
      'core',
      owner,
      [dietDayPhotoJourney],
      join(folder, 'off'),
      options,
      () => ({ state: 'Shutdown' }),
      noRun,
    ),
  );
  assert.throws(() =>
    prepareDietDayPhotoFixture(
      'core',
      owner,
      [dietDayPhotoJourney],
      join(folder, 'duplicate'),
      options,
      () => ({ state: 'Booted' }),
      noRun,
      (output) => {
        for (const color of ['blue', 'green', 'red', 'yellow'])
          writeFileSync(join(output, `synthetic-sent-${color}.png`), 'same');
      },
    ),
  );
  let snapshots = 0;
  assert.throws(() =>
    prepareDietDayPhotoFixture(
      'core',
      owner,
      [dietDayPhotoJourney],
      join(folder, 'lost'),
      options,
      () => ({ state: ++snapshots === 1 ? 'Booted' : 'Shutdown' }),
      noRun,
    ),
  );
});

test('transport readback requires the actual distinct three-plus-one set and successful singleton retry', () => {
  const invocationId = '12345678-1234-1234-1234-123456789abc';
  const good = {
    session: invocationId,
    food: ['blue', 'red', 'yellow'],
    remaining: 'green',
    retried: true,
    rejected: 0,
    catalogReads: 1,
  };
  assert.doesNotThrow(() => verifyDietDayPhotoReceipt(good, invocationId));
  for (const bad of [
    {},
    { ...good, session: 'old-session' },
    { ...good, remaining: 'blue' },
    { ...good, remaining: 'other' },
    { ...good, food: ['blue', 'red'] },
    { ...good, retried: false },
    { ...good, rejected: 1 },
    { ...good, catalogReads: 0 },
  ])
    assert.throws(() => verifyDietDayPhotoReceipt(bad, invocationId));
});

test('diet opt-in is Simulator test-only and shares the closed offline HTTP transport', () => {
  const read = (path) => readFileSync(new URL('../../../' + path, import.meta.url), 'utf8');
  const source = read('apps/mobile/ios/OrotMobile/OwnedDietDayPhotoFixture.swift');
  const transport = read('apps/mobile/ios/OrotMobile/OpenAIProviderModuleSimulatorFixture.swift');
  const bridge = read('apps/mobile/ios/OrotMobile/OpenAIProviderModule.swift');
  assert.match(source, /^#if OROT_TESTS && targetEnvironment\(simulator\)/);
  assert.match(source, /"OROT_TEST_PROFILE"\) == "core"/);
  assert.match(source, /"OROT_E2E_PROBE"\) == "medical-document-import"/);
  assert.match(source, /"OROT_TEST_DAY_PHOTO"\) == "synthetic"/);
  assert.match(source, /"OROT_TEST_SENT_PHOTO"\) == nil/);
  assert.match(
    bridge,
    /#if OROT_TESTS\s+if OwnedSentPhotoTransportFixture.requested \|\| OwnedDietDayPhotoFixture.requested/,
  );
  assert.match(transport, /override class func canInit\(with _: URLRequest\) -> Bool \{\s+true/);
  assert.match(
    transport,
    /if OwnedDietDayPhotoFixture.requested \{\s+let reply = OwnedDietDayPhotoFixture.reply/,
  );
  assert.doesNotMatch(source, /URLSession|dataTask|resume\(\)/);
  assert.match(source, /state.remaining == color, state.food.count == 3, !state.retried/);
  assert.match(source, /state.rejected \+= 1/);
});
