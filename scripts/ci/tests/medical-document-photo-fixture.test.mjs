import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fixture } from './fixtures/ios-test-runner.mjs';
import {
  photoCatalogJourney,
  photoCatalogRotationJourney,
  photoDocumentJourney,
  prepareMedicalDocumentPhoto,
} from '../medical-document-photo-fixture.mjs';
import { iosTestInventory } from '../ios-test-inventory.mjs';

test('seeds only the selected photo journey after verifying the owned booted destination', () => {
  const owner = { udid: 'synthetic-device' };
  const calls = [];
  const verify = (observed, profile) => {
    assert.equal(observed, owner);
    assert.equal(profile, 'fixtures');
    calls.push('verified');
    return { state: 'Booted' };
  };
  const run = (args, options) => {
    assert.deepEqual(args.slice(0, 2), ['addmedia', owner.udid]);
    assert.ok(existsSync(args[2]));
    assert.deepEqual(options, { timeout: 120_000, killSignal: 'SIGKILL' });
    calls.push('seeded');
  };
  prepareMedicalDocumentPhoto('fixtures', owner, 'unrelated', verify, run);
  assert.deepEqual(calls, []);
  prepareMedicalDocumentPhoto('fixtures', owner, photoDocumentJourney, verify, run);
  assert.deepEqual(calls, ['verified', 'seeded']);
  assert.throws(() =>
    prepareMedicalDocumentPhoto(
      'fixtures',
      owner,
      photoDocumentJourney,
      () => ({ state: 'Shutdown' }),
      run,
    ),
  );
  assert.deepEqual(calls, ['verified', 'seeded']);
});

test('seeds the explicit Duo photo acceptance journey on its owned destination', () => {
  const owner = { udid: 'synthetic-duo-device' };
  const calls = [];
  const verify = (observed, profile) => {
    assert.equal(observed, owner);
    assert.equal(profile, 'duo');
    calls.push('verified');
    return { state: 'Booted' };
  };
  const run = (args) => {
    assert.deepEqual(args.slice(0, 2), ['addmedia', owner.udid]);
    assert.ok(existsSync(args[2]));
    calls.push('seeded');
  };

  prepareMedicalDocumentPhoto('duo', owner, photoDocumentJourney, verify, run);

  assert.deepEqual(calls, ['verified', 'seeded']);
});

test('photo journey is admitted to both real fixture profiles', () => {
  assert.ok(iosTestInventory('fixtures', 'calendar').includes(photoDocumentJourney));
  assert.ok(iosTestInventory('health-import').includes(photoDocumentJourney));
});

// Each catalog journey must use a fresh, owned destination and its own synthetic asset seed.
for (const journey of [photoCatalogJourney, photoCatalogRotationJourney]) {
  test(`isolated Core catalog seeds Photos before ${journey.split('/').at(-1)}`, () => {
    const run = fixture(0, 'core', 'all', [journey]);
    try {
      assert.equal(run.outcome.status, 0, run.outcome.stderr);
      const seeds = run.calls.filter(
        (call) => call.name === 'xcrun' && call.args[0] === 'simctl' && call.args[1] === 'addmedia',
      );
      const execution = run.calls.findIndex((call) => call.name === 'xcodebuild');
      assert.equal(seeds.length, 1);
      assert.match(run.outcome.stderr, /"arguments":\["addmedia".*"phase":"finished".*"status":0/);
      assert.ok(run.calls.indexOf(seeds[0]) < execution);
      assert.equal(seeds[0].args[2], 'fixture-udid');
      assert.ok(run.calls[execution].args.includes(`-only-testing:${journey}`));
    } finally {
      rmSync(run.directory, { recursive: true, force: true });
    }
  });
}

test('a failed Photos seed stops the Gallery runner before XCTest', () => {
  const run = fixture(0, 'core', 'all', [photoCatalogRotationJourney], {
    OROT_RUNNER_FIXTURE_ADD_MEDIA_FAILURE: '1',
  });
  try {
    assert.notEqual(run.outcome.status, 0);
    assert.match(run.outcome.stderr, /"arguments":\["addmedia".*"phase":"finished".*"status":71/);
    assert.equal(run.calls.filter((call) => call.args[1] === 'addmedia').length, 1);
    assert.ok(!run.calls.some((call) => call.name === 'xcodebuild'));
  } finally {
    rmSync(run.directory, { recursive: true, force: true });
  }
});

test('fixture runner seeds its owned Photos library before the selected photo journey', () => {
  const run = fixture(0, 'fixtures', 'all', [photoDocumentJourney]);
  try {
    assert.equal(run.outcome.status, 0, run.outcome.stderr);
    const seeds = run.calls.filter(
      (call) => call.name === 'xcrun' && call.args[0] === 'simctl' && call.args[1] === 'addmedia',
    );
    const test = run.calls.findIndex((call) => call.name === 'xcodebuild');
    assert.equal(seeds.length, 1);
    assert.ok(test > run.calls.indexOf(seeds[0]));
    assert.equal(seeds[0].args[2], 'fixture-udid');
  } finally {
    rmSync(run.directory, { recursive: true, force: true });
  }
});

test('only an explicitly preseeded owned Core Gallery rotation can skip addmedia', () => {
  const directory = mkdtempSync(join(tmpdir(), 'orot-gallery-seed-receipt-'));
  const receiptPath = join(directory, 'photo.json');
  const receipt = {
    method: 'simulator-window-drop',
    simulatorUdid: 'fixture-udid',
    assetSha256: 'aba3f3990d6fc675a148169865acd99f190426c0a790413d4d4d9490e820c8b7',
  };
  const verifyInvocation = (data, profile, selection, accepted, environment = {}) => {
    writeFileSync(receiptPath, JSON.stringify(data));
    const run = fixture(0, profile, 'all', selection, {
      // The fake runner models a local operator unless this case enables a CI guard.
      CI: 'false',
      GITHUB_ACTIONS: 'false',
      OROT_IOS_GALLERY_PHOTO_RECEIPT: receiptPath,
      ...environment,
    });
    try {
      assert.equal(run.calls.filter((call) => call.args[1] === 'addmedia').length, 0);
      const execution = run.calls.find((call) => call.name === 'xcodebuild');
      if (accepted) {
        assert.equal(run.outcome.status, 0, run.outcome.stderr);
        assert.ok(execution?.args.includes(`-only-testing:${photoCatalogRotationJourney}`));
        assert.match(run.outcome.stderr, /gallery-operator-photo-receipt-accepted/);
      } else {
        assert.notEqual(run.outcome.status, 0);
        assert.equal(execution, undefined);
      }
    } finally {
      rmSync(run.directory, { recursive: true, force: true });
    }
  };
  try {
    verifyInvocation(receipt, 'core', [photoCatalogRotationJourney], true);
    verifyInvocation(receipt, 'core', [photoCatalogRotationJourney], false, { CI: 'true' });
    verifyInvocation(receipt, 'core', [photoCatalogRotationJourney], false, {
      GITHUB_ACTIONS: 'true',
    });
    verifyInvocation(
      { ...receipt, simulatorUdid: 'another-device' },
      'core',
      [photoCatalogRotationJourney],
      false,
    );
    verifyInvocation(
      { ...receipt, assetSha256: 'different' },
      'core',
      [photoCatalogRotationJourney],
      false,
    );
    verifyInvocation(
      { ...receipt, method: 'automatic-fallback' },
      'core',
      [photoCatalogRotationJourney],
      false,
    );
    verifyInvocation(receipt, 'core', [photoCatalogJourney], false);
    verifyInvocation(receipt, 'fixtures', [photoDocumentJourney], false);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
