import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  IOS_INTEGRATION_COHORT_NAMES,
  IOS_TEST_COHORT_NAMES,
  iosTestExecutionPlan,
} from '../../ios-test-execution-plan.mjs';
import { iosTestCohortTasks } from '../../ios-test-cohorts.mjs';
import { iosTestInventory } from '../../ios-test-inventory.mjs';

export const context = { sourceSha: 'a'.repeat(40), runId: '123', attempt: '1' };
export const artifact = (cohort) =>
  `ios-cohort-report-${cohort}-${context.runId}-${context.attempt}`;

/** The artifact names that each job of the workflow passes on, by the attempt that made them. */
export function jobOutputs({ debug = 1, release = 1, products = 1, evidence = 1 } = {}) {
  return {
    debug_products: { outputs: { artifact_name: `ios-test-debug-products-123-${debug}` } },
    release_products: { outputs: { artifact_name: `ios-test-release-products-123-${release}` } },
    authentication: {
      outputs: {
        products_artifact: `ios-focused-products-123-${products}`,
        evidence_artifact: `ios-focused-execution-123-${evidence}`,
      },
    },
  };
}

export function planReports(t, selectedCohorts = IOS_TEST_COHORT_NAMES) {
  const root = mkdtempSync(join(tmpdir(), 'orot-feature-reports-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const entry of iosTestExecutionPlan(selectedCohorts)) {
    const path = join(root, artifact(entry.cohort));
    mkdirSync(path);
    writeFileSync(
      join(path, 'results.json'),
      JSON.stringify({
        schemaVersion: 2,
        ...context,
        cohort: entry.cohort,
        passed: true,
        tasks: iosTestCohortTasks(entry.cohort).map((task) => ({
          ...task,
          status: 'passed',
          observations: task.identifiers.map((identifier) => ({
            identifier,
            result: 'Passed',
            duration: 1,
          })),
        })),
      }),
    );
  }
  // These synthetic receipts exercise the CLI policy. They make no claim about an Apple service invocation.
  let attachments = null;
  const speech = selectedCohorts.find((cohort) => cohort.startsWith('speech'));
  if (speech) {
    attachments = join(root, artifact(speech), 'speech-integration/attachments');
    mkdirSync(attachments, { recursive: true });
    const fixture = JSON.parse(
      readFileSync('apps/mobile/e2e/transcription/fixtures/synthetic-korean.json', 'utf8'),
    );
    const manifest = [
      {
        attachments: fixture.cases.map((entry) => {
          const name = entry.id + '.json';
          writeFileSync(
            join(attachments, name),
            JSON.stringify({
              id: entry.id,
              expectedText: entry.expectedText,
              inputSha256: entry.audio.sha256,
              syntheticAudio: true,
              serviceResult: true,
              recognizedText: entry.expectedText,
              engine: 'dictation_transcriber',
            }),
          );
          return {
            suggestedHumanReadableName: 'speech-korean-' + entry.id,
            exportedFileName: name,
          };
        }),
      },
    ];
    writeFileSync(join(attachments, 'manifest.json'), JSON.stringify(manifest));
  }
  let authentication = null;
  const complete = [IOS_TEST_COHORT_NAMES, IOS_INTEGRATION_COHORT_NAMES];
  if (complete.some((names) => JSON.stringify(selectedCohorts) === JSON.stringify(names))) {
    authentication = root + '-authentication';
    t.after(() => rmSync(authentication, { recursive: true, force: true }));
    const udid = '11111111-2222-3333-4444-555555555555';
    const tests = iosTestInventory('core', 'authentication');
    mkdirSync(join(authentication, 'product-artifact'), { recursive: true });
    mkdirSync(join(authentication, 'results.xcresult/Data'), { recursive: true });
    writeFileSync(
      join(authentication, 'product-artifact/manifest.json'),
      JSON.stringify({
        context: {
          ...context,
          spec: { configuration: 'Release', compatibleExecutions: ['core'] },
        },
      }),
    );
    writeFileSync(join(authentication, 'simulator-owner.json'), JSON.stringify({ udid }));
    writeFileSync(join(authentication, 'results.xcresult/Info.plist'), 'synthetic result bundle');
    writeFileSync(
      join(authentication, 'results.json'),
      JSON.stringify({
        observations: tests.map((identifier) => ({ identifier, result: 'Passed', duration: 1 })),
      }),
    );
    writeFileSync(
      join(authentication, 'biometric-controls.log'),
      [
        `FACE_ID_OWNER_APP_LAUNCHED udid=${udid}`,
        `FACE_ID_ACTION_BEGIN action=enroll udid=${udid}`,
        `FACE_ID_ACTION_SENT action=enroll udid=${udid}`,
        `FACE_ID_ACTION_BEGIN action=authorize udid=${udid}`,
        `FACE_ID_AUTHORIZATION_INPUT_SENT count=1 udid=${udid}`,
        `FACE_ID_TEST_RESULT exit=0 authorization_inputs=1 udid=${udid}`,
      ].join('\n'),
    );
  }
  return { root, attachments, authentication };
}

export function aggregate(
  root,
  selectedCohorts = IOS_TEST_COHORT_NAMES,
  validationTier = 'full',
  oauthRequired = true,
  { attempt = context.attempt, jobs = jobOutputs() } = {},
) {
  const args = ['scripts/ci/ios-test-plan-results.mjs', root];
  return spawnSync(process.execPath, args, {
    encoding: 'utf8',
    env: {
      ...process.env,
      GITHUB_SHA: context.sourceSha,
      GITHUB_RUN_ID: context.runId,
      GITHUB_RUN_ATTEMPT: attempt,
      OROT_IOS_EXECUTION_RESULTS: JSON.stringify(jobs),
      OROT_IOS_TEST_COHORTS: JSON.stringify(selectedCohorts),
      OROT_IOS_VALIDATION_TIER: validationTier,
      OROT_IOS_OAUTH_TESTS: String(oauthRequired),
      OROT_IOS_AUTHENTICATION_EVIDENCE: existsSync(root + '-authentication')
        ? root + '-authentication'
        : '',
    },
  });
}
