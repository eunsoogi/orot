import { IOS_TEST_COHORT_NAMES, iosTestExecutionPlan } from './ios-test-execution-plan.mjs';
import {
  isIosValidationTier,
  tierIncludesAuthentication,
  validateTierSelection,
} from './ios-validation-tier.mjs';

/** Requires the selection result, every selected producer and executor, and explicit skips for unused configurations. */
export function validateIosTestExecutionResults(
  results,
  selectedCohorts,
  oauthRequired,
  validationTier,
) {
  const plan = iosTestExecutionPlan(selectedCohorts);
  if (typeof oauthRequired !== 'boolean')
    throw new Error('Integration completeness requires a boolean OAuth selection');
  if (!isIosValidationTier(validationTier))
    throw new Error('Integration completeness requires a known validation tier');
  if (plan.length !== selectedCohorts.length || plan.length === 0)
    throw new Error('Integration completeness requires a nonempty selected plan');
  validateTierSelection(validationTier, selectedCohorts, oauthRequired);
  const integration = validationTier === 'integration';

  const selected = new Set(selectedCohorts);
  const notSelectedCohorts = IOS_TEST_COHORT_NAMES.filter((cohort) => !selected.has(cohort));
  const hasDebug = plan.some((entry) => entry.configuration === 'Debug');
  const hasRelease = plan.some((entry) => entry.configuration === 'Release');
  const expected = {
    // The workflow passes every direct dependency, so provenance selection must also succeed.
    // The daily integration run has a fixed selection, and its Speech job is not one of a full run.
    ...(integration ? { speech_integration: 'success' } : { selection: 'success' }),
    plan: 'success',
    production_validation: 'success',
    oauth_products: oauthRequired ? 'success' : 'skipped',
    debug_products: hasDebug ? 'success' : 'skipped',
    release_products: hasRelease ? 'success' : 'skipped',
    debug_execution: hasDebug ? 'success' : 'skipped',
    release_execution: hasRelease ? 'success' : 'skipped',
    // Full scope includes the same-run protected Keychain tests after the cohort executors.
    authentication: tierIncludesAuthentication(validationTier) ? 'success' : 'skipped',
  };
  if (!results || typeof results !== 'object' || Array.isArray(results))
    throw new Error('Integration completeness requires a workflow job result object');
  for (const [name, expectedResult] of Object.entries(expected)) {
    if (!Object.hasOwn(results, name))
      throw new Error(`${name} expected ${expectedResult}, received missing`);
    if (results[name]?.result !== expectedResult)
      throw new Error(
        `${name} expected ${expectedResult}, received ${results[name]?.result ?? 'missing'}`,
      );
  }
  // Build and tests share one job, so its result alone would also accept a job without the tests.
  if (oauthRequired && !results.oauth_products.outputs?.receipt_artifact)
    throw new Error('oauth_products passed without the receipt of its tests');
  const unexpected = Object.keys(results).filter((name) => !Object.hasOwn(expected, name));
  if (unexpected.length)
    throw new Error(`Unexpected integration job results: ${unexpected.join(', ')}`);
  return {
    // Completeness is hosted application E2E, not evidence of supported-host file protection.
    scope: integration ? 'hosted-integration' : 'hosted-application-e2e',
    securityIntegration: 'separate-not-attested',
    selectedCohorts,
    notSelectedCohorts,
    executedCohorts: selectedCohorts,
    notExecutedCohorts: [],
    oauthRequired,
    validationTier,
  };
}

function requiredJson(name) {
  try {
    return JSON.parse(process.env[name] ?? '');
  } catch {
    throw new Error(`Integration completeness requires valid JSON in ${name}`);
  }
}

function main() {
  const results = requiredJson('OROT_IOS_EXECUTION_RESULTS');
  const cohorts = requiredJson('OROT_IOS_TEST_COHORTS');
  const validationTier = process.env.OROT_IOS_VALIDATION_TIER;
  const oauth = process.env.OROT_IOS_OAUTH_TESTS;
  if (oauth !== 'true' && oauth !== 'false')
    throw new Error('Integration completeness requires the OAuth selection decision');
  const summary = validateIosTestExecutionResults(
    results,
    cohorts,
    oauth === 'true',
    validationTier,
  );
  process.stdout.write(JSON.stringify(summary) + '\n');
}

if (process.argv[1]?.endsWith('/ios-test-execution-completeness.mjs')) main();
