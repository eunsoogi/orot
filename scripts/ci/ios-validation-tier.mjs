import { IOS_INTEGRATION_COHORT_NAMES, IOS_TEST_COHORT_NAMES } from './ios-test-execution-plan.mjs';

const TIERS = new Set([
  'pr',
  'main-impact',
  'full',
  'candidate',
  'integration',
  'diagnostic',
  'unclassified',
]);

/** Full is reserved for main schedule or non-candidate manual runs; candidate provenance takes precedence. */
export function iosValidationTierForEvent(eventName, ref, candidatePrNumber = '') {
  if (eventName === 'pull_request') return 'pr';
  if (eventName === 'push' && ref === 'refs/heads/main') return 'main-impact';
  if (eventName === 'workflow_dispatch') {
    if (typeof candidatePrNumber === 'string' && candidatePrNumber !== '') return 'candidate';
    if (ref === 'refs/heads/main') return 'full';
    return 'diagnostic';
  }
  if (eventName === 'schedule' && ref === 'refs/heads/main') return 'full';
  return 'unclassified';
}

export function isIosValidationTier(value) {
  return TIERS.has(value);
}

/** These tiers also run the protected Keychain tests in their own job. */
export function tierIncludesAuthentication(tier) {
  return ['full', 'candidate', 'integration'].includes(tier);
}

/** Require the whole inventory of a tier that promises one, so that no test is left out unnoticed. */
export function validateTierSelection(tier, selectedCohorts, oauthRequired) {
  // Candidate runs repeat the Full boundary without changing their separate provenance tier.
  if (tier === 'full' || tier === 'candidate')
    validateFullIosSelection(selectedCohorts, oauthRequired);
  if (tier !== 'integration') return;
  if (JSON.stringify(selectedCohorts) !== JSON.stringify(IOS_INTEGRATION_COHORT_NAMES))
    throw new Error('Integration validation requires every cohort without a UI test');
  if (oauthRequired !== true) throw new Error('Integration validation requires OAuth execution');
}

export function validateFullIosSelection(selectedCohorts, oauthRequired) {
  if (
    !Array.isArray(selectedCohorts) ||
    JSON.stringify(selectedCohorts) !== JSON.stringify(IOS_TEST_COHORT_NAMES)
  )
    throw new Error('Full validation requires the canonical complete cohort inventory');
  if (oauthRequired !== true) throw new Error('Full validation requires OAuth execution');
}
