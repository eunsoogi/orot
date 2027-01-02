import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { prepareSelectedMedicalDocumentPhoto } from './medical-document-photo-fixture.mjs';
import { iosTestSelectionProfile } from './ios-test-config.mjs';
import { runIosSimulatorCommand, verifyIosTestSimulator } from './ios-test-simulator.mjs';

export const dietDayPhotoJourney =
  'OrotUITests/DietDayPhotoReviewUITests/testPartialReviewRetainsFoodAndReclassifiesOnlyUncheckedPhoto';
/** Existing document selection keeps its own admission and seeding rules. */
export function prepareSelectedPhotoFixtures(profile, owner, tests, results, options) {
  prepareSelectedMedicalDocumentPhoto(profile, owner, tests, options);
  return prepareDietDayPhotoFixture(profile, owner, tests, results, options);
}

const colors = ['blue', 'green', 'red', 'yellow'];

/** Admit only the isolated explicitly selected test; never put Photos assets on
 * an ordinary suite or a different destination. Its actual native scan is the
 * authority for what was registered, not this host seed. */
export function prepareDietDayPhotoFixture(
  profile,
  owner,
  tests,
  results,
  { explicitSelection, fixtureSession },
  verify = verifyIosTestSimulator,
  run = runIosSimulatorCommand,
  generate = (folder) =>
    execFileSync(process.execPath, [
      resolve('scripts/ci/generate-sent-photo-fixture.mjs'),
      folder,
      '--diet-day',
    ]),
) {
  if (!tests.includes(dietDayPhotoJourney)) return false;
  if (
    iosTestSelectionProfile(profile) !== 'core' ||
    !explicitSelection ||
    fixtureSession ||
    tests.length !== 1
  )
    throw new Error('Day photo classification requires its own explicitly selected Core Simulator');
  if (verify(owner, profile).state !== 'Booted')
    throw new Error('Day photo fixture requires a booted owned destination');
  const folder = resolve(results) + '.diet-photo-assets';
  mkdirSync(folder);
  generate(folder);
  const assets = colors.map((color) => join(folder, `synthetic-sent-${color}.png`));
  const hashes = assets.map((asset) =>
    createHash('sha256').update(readFileSync(asset)).digest('hex'),
  );
  if (new Set(hashes).size !== colors.length)
    throw new Error('Day photo fixture requires four distinct synthetic images');
  if (verify(owner, profile).state !== 'Booted')
    throw new Error('Day photo fixture lost its owned destination before import');
  run(['addmedia', owner.udid, ...assets], { timeout: 120_000, killSignal: 'SIGKILL' });
  writeFileSync(join(folder, 'seed.json'), JSON.stringify({ udid: owner.udid, colors, hashes }), {
    flag: 'wx',
  });
  return true;
}

/** The actual provider URLProtocol, which claims every URL in its isolated
 * session and never forwards, writes the readback after accepted/rejected
 * requests. UI success alone is not accepted as transport evidence. */
export function verifyDietDayPhotoReceipt(receipt, invocationId) {
  const accepted = [...(Array.isArray(receipt?.food) ? receipt.food : []), receipt?.remaining];
  if (
    receipt?.session !== invocationId.toLowerCase() ||
    receipt?.food?.length !== 3 ||
    new Set(accepted).size !== 4 ||
    accepted.sort().join(',') !== colors.join(',') ||
    receipt?.retried !== true ||
    receipt?.rejected !== 0 ||
    !Number.isInteger(receipt?.catalogReads) ||
    receipt.catalogReads < 1
  )
    throw new Error(
      'Day photo fixture transport receipt does not prove the accepted 3+1+1 request set',
    );
}

export function collectDietDayPhotoReceipt(
  profile,
  owner,
  results,
  invocationId,
  verify = verifyIosTestSimulator,
  run = runIosSimulatorCommand,
) {
  if (verify(owner, profile).state !== 'Booted')
    throw new Error('Day photo fixture readback requires its booted owned destination');
  const container = run(['get_app_container', owner.udid, 'com.orot.mobile', 'data']).trim();
  if (!isAbsolute(container)) throw new Error('Day photo fixture app container is unavailable');
  const bytes = readFileSync(join(container, 'Library/Caches/OrotDietDayPhotoFixture.json'));
  writeFileSync(resolve(results) + '.diet-photo-receipt.json', bytes, { flag: 'wx' });
  verifyDietDayPhotoReceipt(JSON.parse(bytes), invocationId);
}
