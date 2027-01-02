import { createHash } from 'node:crypto';
import { lstatSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  computeIosCacheFingerprints,
  listChangedIosBuildInputs,
} from './ios-cache-fingerprint.mjs';
import {
  readIosBuildInputSnapshot,
  writeIosBuildInputSnapshot,
} from './ios-build-input-snapshot.mjs';

// Capture the tracked SwiftPM outputs so later integration build stages cannot change them silently.
export const EXPECTED_SWIFTPM_INPUT_HASHES_ENV = 'EXPECTED_SWIFTPM_INPUT_HASHES_JSON';

const HASH_PATTERN = /^[a-f0-9]{64}$/;
const EXPECTED_BUILD_FINGERPRINT_ENV = 'EXPECTED_IOS_BUILD_INPUT_FINGERPRINT';
const EXPECTED_PLATFORM_FINGERPRINT_ENV = 'EXPECTED_IOS_PLATFORM_DEPENDENCY_FINGERPRINT';
const INPUTS = {
  privacyManifest: 'apps/mobile/ios/OrotMobile/PrivacyInfo.xcprivacy',
  projectFile: 'apps/mobile/ios/OrotMobile.xcodeproj/project.pbxproj',
};

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function validateHashes(value, label) {
  const keys = Object.keys(INPUTS).sort();
  if (
    !isRecord(value) ||
    Object.keys(value).sort().join(',') !== keys.join(',') ||
    keys.some((key) => typeof value[key] !== 'string' || !HASH_PATTERN.test(value[key]))
  ) {
    throw new Error(`Invalid ${label} SwiftPM input hashes.`);
  }
  return {
    privacyManifest: value.privacyManifest,
    projectFile: value.projectFile,
  };
}

export function readExpectedSwiftpmInputHashes() {
  const serialized = process.env[EXPECTED_SWIFTPM_INPUT_HASHES_ENV];
  if (serialized === undefined) return null;
  let parsed;
  try {
    parsed = JSON.parse(serialized);
  } catch {
    throw new Error('Invalid serialized expected SwiftPM input hashes.');
  }
  return validateHashes(parsed, 'expected');
}

export function readSwiftpmInputHashes(repositoryRoot = process.cwd()) {
  const root = resolve(repositoryRoot);
  const hashes = {};
  for (const [name, path] of Object.entries(INPUTS)) {
    const absolutePath = join(root, path);
    const stat = lstatSync(absolutePath);
    if (stat.isSymbolicLink() || !stat.isFile()) {
      throw new Error(`Refusing to fingerprint a non-file SwiftPM input: ${path}`);
    }
    hashes[name] = createHash('sha256').update(readFileSync(absolutePath)).digest('hex');
  }
  return hashes;
}

export function assertSwiftpmInputHashesEqual(actual, expected, stage) {
  const current = validateHashes(actual, 'observed');
  const captured = validateHashes(expected, 'expected');
  const changed = Object.keys(INPUTS).filter((name) => current[name] !== captured[name]);
  if (changed.length > 0) {
    throw new Error(`SwiftPM input hashes changed ${stage}: ${changed.join(',')}`);
  }
}

function readExpectedFingerprints() {
  const fingerprints = {
    buildInputs: process.env[EXPECTED_BUILD_FINGERPRINT_ENV],
    platformDependencies: process.env[EXPECTED_PLATFORM_FINGERPRINT_ENV],
  };
  if (
    !HASH_PATTERN.test(fingerprints.buildInputs ?? '') ||
    !HASH_PATTERN.test(fingerprints.platformDependencies ?? '')
  ) {
    throw new Error('Missing or invalid prebuild Ios cache fingerprints.');
  }
  return fingerprints;
}

export function readExpectedIosCacheFingerprints() {
  // Local cache checks may omit both job-scoped values and use the full source scan instead.
  const hasBuildInputs = process.env[EXPECTED_BUILD_FINGERPRINT_ENV] !== undefined;
  const hasPlatformDependencies = process.env[EXPECTED_PLATFORM_FINGERPRINT_ENV] !== undefined;
  if (!hasBuildInputs && !hasPlatformDependencies) return null;
  return readExpectedFingerprints();
}

function assertFingerprintsEqual(actual, expected, stage) {
  const changed = ['buildInputs', 'platformDependencies'].filter(
    (name) => actual[name] !== expected[name],
  );
  if (changed.length > 0) {
    throw new Error(
      `Refusing to continue after prebuild_fingerprint_mismatch ${stage}: ${changed.join(',')}`,
    );
  }
}

function computeFingerprints(repositoryRoot, inputHashes) {
  return computeIosCacheFingerprints(repositoryRoot, {
    privacyManifestInputHash: inputHashes.privacyManifest,
    swiftpmProjectInputHash: inputHashes.projectFile,
  });
}

function rejectUnexpectedBuildInputChanges(repositoryRoot, stage) {
  const unexpected = listChangedIosBuildInputs(repositoryRoot);
  if (unexpected.length > 0) {
    throw new Error(
      `Refusing to continue after unexpected build-input changes ${stage}: ${JSON.stringify(unexpected)}`,
    );
  }
}

export function recordPreparedIosBuildInputs(
  repositoryRoot,
  profile,
  manifest,
  shouldSnapshot = true,
) {
  const baseline = readExpectedSwiftpmInputHashes();
  if (!baseline) {
    if (process.env.GITHUB_ACTIONS === 'true' && process.env.GITHUB_ENV) {
      throw new Error('Expected SwiftPM input hashes are required in GitHub Actions.');
    }
    return;
  }
  const fingerprints = readExpectedFingerprints();
  // Snapshot the pre-install source hashes before the official SwiftPM setup can generate integration files.
  assertSwiftpmInputHashesEqual(
    readSwiftpmInputHashes(repositoryRoot),
    baseline,
    'before cache lookup',
  );
  assertFingerprintsEqual(manifest, fingerprints, 'before cache lookup');
  if (!shouldSnapshot) return;
  writeIosBuildInputSnapshot(profile, {
    schemaVersion: 2,
    profile,
    stage: 'prepared',
    baseline,
    fingerprints,
  });
}

export function validateIosInputsBeforeCacheLookup(repositoryRoot, manifest) {
  const baseline = readExpectedSwiftpmInputHashes();
  if (!baseline) {
    if (process.env.GITHUB_ACTIONS === 'true' && process.env.GITHUB_ENV) {
      throw new Error('Expected SwiftPM input hashes are required in GitHub Actions.');
    }
    return;
  }
  assertSwiftpmInputHashesEqual(
    readSwiftpmInputHashes(repositoryRoot),
    baseline,
    'before cache lookup',
  );
  assertFingerprintsEqual(manifest, readExpectedFingerprints(), 'before cache lookup');
}

export function verifyIosBuildInputs(repositoryRoot, profile) {
  if (process.env.GITHUB_ACTIONS !== 'true') {
    throw new Error('Ios build-input verification is limited to GitHub Actions runners.');
  }
  const baseline = readExpectedSwiftpmInputHashes();
  if (!baseline) throw new Error('Expected SwiftPM input hashes are required.');
  const fingerprints = readExpectedFingerprints();
  const snapshot = readIosBuildInputSnapshot(profile);
  if (snapshot.stage !== 'prepared') {
    throw new Error(`Ios build-input snapshot was not prepared for ${profile}.`);
  }
  assertSwiftpmInputHashesEqual(snapshot.baseline, baseline, 'after cache preparation');
  assertFingerprintsEqual(snapshot.fingerprints, fingerprints, 'after cache preparation');

  // Official setup refreshes generated outputs without rewriting committed source.
  // Preserve the verified source baseline through the native build.
  rejectUnexpectedBuildInputChanges(repositoryRoot, 'after SwiftPM install');
  const current = computeFingerprints(repositoryRoot, baseline);
  assertFingerprintsEqual(current, fingerprints, 'after SwiftPM install');
  const afterInstall = readSwiftpmInputHashes(repositoryRoot);
  assertSwiftpmInputHashesEqual(afterInstall, baseline, 'after SwiftPM setup');
  writeIosBuildInputSnapshot(profile, {
    ...snapshot,
    stage: 'verified',
    afterInstall,
  });
  return { baseline, afterInstall, fingerprints };
}

export function verifyIosBuildInputsBeforeManifest(repositoryRoot, profile, manifest) {
  const baseline = readExpectedSwiftpmInputHashes();
  if (!baseline) {
    const current = readSwiftpmInputHashes(repositoryRoot);
    return { baseline: current, afterInstall: current };
  }
  const snapshot = readIosBuildInputSnapshot(profile);
  if (snapshot.stage !== 'verified') {
    throw new Error(`Ios build-input snapshot is not verified for ${profile}.`);
  }
  assertSwiftpmInputHashesEqual(snapshot.baseline, baseline, 'before manifest write');
  assertSwiftpmInputHashesEqual(
    readSwiftpmInputHashes(repositoryRoot),
    snapshot.afterInstall,
    'after build-input verification and before manifest write',
  );
  assertFingerprintsEqual(manifest, snapshot.fingerprints, 'before manifest write');
  rejectUnexpectedBuildInputChanges(repositoryRoot, 'before manifest write');
  return { baseline: snapshot.baseline, afterInstall: snapshot.afterInstall };
}
