import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import {
  verifyFaceIdControlLog,
  verifyAuthenticationResultBundle,
} from './ios-authentication-evidence.mjs';
import { focusedIosTestCohorts, selectFocusedIosTests } from './ios-focused-selection.mjs';
import { verifyIosTestCohortResults } from './ios-test-cohort-results.mjs';
import { verifyIosObservationList } from './ios-test-results.mjs';
import { verifyFocusedRuntimeEvidence } from './ios-focused-runtime-evidence.mjs';
import { artifactAttempt, newestCohortReports } from './ios-run-artifact.mjs';
import { iosTestCohort } from './ios-test-cohorts.mjs';

/**
 * Folders below the evidence directory where the dispatcher puts the report of a mode. Every other mode
 * reports at the top level. The execution job uploads by name, so each folder must also be in its upload.
 */
export const focusedReportFolders = {
  fixture: 'fixtures',
  backup: 'backup',
  'local-model': 'local-model',
  'speech-journey': 'speech-journey',
  'fixture-isolation': 'fixture-isolation',
  'recording-persistence': 'recording-persistence',
  'state-persistence': 'state-persistence',
  'encounter-review-persistence': 'encounter-review-persistence',
};

/** Verify one downloaded focused artifact against its workflow selection and exact run provenance. */
export function verifyFocusedIosResults(profile, file, name, directory, context) {
  const { sourceSha, runId, attempt } = context ?? {};
  // Finished jobs of earlier attempts keep their evidence, so each part names the attempt that made it.
  const { selectionAttempt = attempt, productAttempt = attempt } = context ?? {};
  const { evidenceAttempt = attempt } = context ?? {};
  if (
    !directory ||
    !/^[a-f0-9]{40}$/.test(sourceSha ?? '') ||
    !/^[1-9]\d*$/.test(String(runId ?? '')) ||
    !/^[1-9]\d*$/.test(String(attempt ?? ''))
  )
    throw new Error('Focused result verification requires selection and downloaded evidence');

  const selection = selectFocusedIosTests(profile, file, name);
  if (context.candidate) {
    const receipt = JSON.parse(
      readFileSync(join(directory, 'selection/ios-candidate-selection.json'), 'utf8'),
    );
    if (
      receipt.headSha !== sourceSha ||
      receipt.runId !== String(runId) ||
      receipt.attempt !== String(selectionAttempt) ||
      receipt.fullValidation !== false ||
      receipt.profile !== selection.profile ||
      receipt.configuration !== selection.configuration ||
      receipt.mode !== selection.mode ||
      !isDeepStrictEqual(receipt.identifiers, selection.identifiers) ||
      !isDeepStrictEqual(receipt.cohorts, focusedIosTestCohorts(selection))
    )
      throw new Error('Focused candidate selection receipt does not match this execution');
  }
  const manifestBytes = readFileSync(join(directory, 'product-artifact/manifest.json'));
  const manifest = JSON.parse(manifestBytes);
  if (
    context.candidate &&
    (!/^[a-f0-9]{64}$/.test(context.manifestDigest ?? '') ||
      createHash('sha256').update(manifestBytes).digest('hex') !== context.manifestDigest)
  )
    throw new Error('Focused candidate manifest digest mismatch');
  const product = manifest.context;
  if (
    product.sourceSha !== sourceSha ||
    String(product.runId) !== String(runId) ||
    String(product.attempt) !== String(productAttempt) ||
    product.spec.configuration !== selection.configuration ||
    !product.spec.compatibleExecutions.includes(selection.profile)
  )
    throw new Error('Focused results belong to a stale or incompatible integration product');

  const folder = focusedReportFolders[selection.mode];
  const reportFile = folder ? `${folder}/results.json` : 'results.json';
  const cohorts = focusedIosTestCohorts(selection);
  const runtimeEvidence = (path, runtimeProfile, runtimeAttempt, cohort) => {
    const owner = JSON.parse(readFileSync(join(path, 'simulator-owner.json'), 'utf8'));
    const cleanup = JSON.parse(
      readFileSync(join(path, 'simulator-owner.json.cleanup.json'), 'utf8'),
    );
    if (cleanup.udid !== owner.udid || cleanup.absent !== true)
      throw new Error('Focused candidate cleanup does not match the owned destination');
    const records = readFileSync(join(path, 'simulator-owner.json.preparation.jsonl'), 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
    return {
      ...verifyFocusedRuntimeEvidence(
        owner,
        records,
        runtimeProfile,
        { runId, attempt: runtimeAttempt },
        cohort,
      ),
      cleanupAbsent: true,
    };
  };
  const runtimes = [];
  let actual;
  if (cohorts.length) {
    const reports = join(directory, 'cohorts');
    const newest = newestCohortReports(reports, cohorts, () => productAttempt, {
      GITHUB_RUN_ID: String(runId),
      GITHUB_RUN_ATTEMPT: String(attempt),
    });
    actual = cohorts.flatMap((cohort) => {
      const report = newest.get(cohort);
      const path = join(reports, report.name);
      if (context.candidate)
        runtimes.push(
          runtimeEvidence(path, iosTestCohort(cohort).profiles[0], report.attempt, cohort),
        );
      return verifyIosTestCohortResults(
        JSON.parse(readFileSync(join(path, 'results.json'), 'utf8')),
        cohort,
        { sourceSha, runId: String(runId), attempt: report.attempt },
      );
    });
  } else {
    if (context.candidate)
      runtimes.push(runtimeEvidence(directory, selection.profile, evidenceAttempt));
    actual = JSON.parse(readFileSync(join(directory, reportFile), 'utf8')).observations;
  }

  // Authentication is counted separately; its real Device Hub inputs and xcresult are mandatory.
  const observations = verifyIosObservationList(actual, selection.identifiers);
  let authenticationEvidence;
  if (selection.mode === 'authentication') {
    const owner = JSON.parse(readFileSync(join(directory, 'simulator-owner.json'), 'utf8'));
    verifyAuthenticationResultBundle(join(directory, 'results.xcresult'));
    authenticationEvidence = {
      ...verifyFaceIdControlLog(join(directory, 'biometric-controls.log'), owner.udid),
      selectedCases: observations.length,
    };
  }
  return {
    sourceSha,
    runId: String(runId),
    attempt: String(attempt),
    productAttempt: String(productAttempt),
    profile: selection.profile,
    configuration: selection.configuration,
    identifiers: selection.identifiers,
    ...(context.candidate ? { manifestDigest: context.manifestDigest, runtimes } : {}),
    selectedCases: observations.length,
    fullValidation: false,
    ...(authenticationEvidence
      ? { authenticationEvidence, authenticationObservations: observations }
      : {}),
  };
}

if (process.argv[1]?.endsWith('/ios-focused-results.mjs')) {
  const [profile, file, name, directory] = process.argv.slice(2);
  // Jobs that did not run name no artifact. Any other absence keeps the current attempt.
  const madeIn = (name) => (process.env[name] ? artifactAttempt(process.env[name]) : undefined);
  const result = verifyFocusedIosResults(profile, file, name, directory, {
    sourceSha: process.env.GITHUB_SHA,
    runId: process.env.GITHUB_RUN_ID,
    attempt: process.env.GITHUB_RUN_ATTEMPT,
    selectionAttempt: madeIn('OROT_FOCUSED_SELECTION_ARTIFACT'),
    productAttempt: madeIn('OROT_IOS_PRODUCT_ARTIFACT'),
    evidenceAttempt: madeIn('OROT_FOCUSED_EVIDENCE_ARTIFACT'),
    candidate: process.env.OROT_FOCUSED_CANDIDATE === 'true',
    manifestDigest: process.env.OROT_FOCUSED_MANIFEST_DIGEST,
  });
  console.log(JSON.stringify(result));
}
