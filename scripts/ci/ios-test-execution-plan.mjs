import { iosTestCohort, iosTestCohortTasks } from './ios-test-cohorts.mjs';
import { iosTestInventory } from './ios-test-inventory.mjs';
import { iosTestBuildSpec } from './ios-test-config.mjs';

/** Cohorts with the same job name run one after the other in one job. Each keeps its own cases, results and report. */
const names = [
  ['core-integration', 'Core and encounter review'],
  ['core-ui', 'UI'],
  ['recording-evidence', 'Recording evidence'],
  ['persistence', 'Persistence and local model'],
  ['encounter-review-persistence', 'Core and encounter review'],
  ['backup', 'Backup'],
  ['local-model', 'Persistence and local model'],
  ['navigation-features', 'Navigation / Features'],
  ['navigation-routes', 'Navigation / Routes'],
  ['navigation-accessibility', 'Navigation / Accessibility'],
  ['navigation-responsiveness', 'Navigation / Responsiveness'],
  ['navigation-imports', 'Navigation / Imports'],
  ['recordings-controls', 'Recordings / Controls'],
  ['recordings-review', 'Recordings / Review'],
  ['recordings-playback', 'Recordings / Playback'],
  ['questions-review', 'Questions / Review'],
  ['questions-conversation', 'Questions / Conversation'],
  ['questions-accessibility', 'Questions / Accessibility'],
  ['questions-literature', 'Questions / Literature'],
  ['calendar-consent', 'Calendar / Consent'],
  ['calendar-appointments', 'Calendar / Appointments'],
  ['provider', 'Provider'],
  ['health-observations', 'Health observations'],
  ['health-recovery', 'Health recovery'],
  ['microphone', 'Microphone'],
  ['selection', 'Selection'],
  ['speech', 'Speech'],
];

/** Part of `speech` in the complete inventory, so it is planned only for the daily integration run. */
const integrationOnly = [['speech-integration', 'Speech integration']];

/** Cohorts without a UI test. They run daily, while only a person starts the complete inventory. */
export const IOS_INTEGRATION_COHORT_NAMES = Object.freeze([
  'core-integration',
  'persistence',
  'encounter-review-persistence',
  'local-model',
  'provider',
  'speech-integration',
]);

export const IOS_TEST_COHORT_NAMES = Object.freeze(names.map(([cohort]) => cohort));

/** Validate the maintained hosted E2E inventory; separate security integration never counts as an executed cohort. */
export function iosTestExecutionPlan(selectedCohorts = IOS_TEST_COHORT_NAMES) {
  const describe = ([cohort, name]) => {
    const definition = iosTestCohort(cohort);
    return {
      cohort,
      name,
      profile: definition.profiles[0],
      configuration: definition.config.configuration,
      minutes: definition.minutes,
    };
  };
  const plan = names.map(describe);
  const profiles = new Set(
    ['core', 'provider-data'].flatMap((profile) => iosTestBuildSpec(profile).compatibleExecutions),
  );
  const expected = new Set([
    ...[...profiles].flatMap((profile) => iosTestInventory(profile)),
    ...iosTestInventory('speech', 'preparation'),
  ]);
  const actual = plan.flatMap((entry) =>
    iosTestCohortTasks(entry.cohort).flatMap((task) => task.identifiers),
  );
  if (
    actual.length !== new Set(actual).size ||
    actual.length !== expected.size ||
    actual.some((id) => !expected.has(id))
  )
    throw new Error('Hosted iOS plan omits or repeats maintained observations');
  const selectable = [...names, ...integrationOnly];
  if (
    !Array.isArray(selectedCohorts) ||
    selectedCohorts.length === 0 ||
    new Set(selectedCohorts).size !== selectedCohorts.length ||
    selectedCohorts.some((cohort) => !selectable.some(([name]) => name === cohort)) ||
    // Both contain the same Speech tests, and no test may run twice in one plan.
    (selectedCohorts.includes('speech') && selectedCohorts.includes('speech-integration'))
  )
    throw new Error('Hosted iOS selection must contain unique known cohorts');
  const selected = new Set(selectedCohorts);
  return [...plan, ...integrationOnly.map(describe)].filter((entry) => selected.has(entry.cohort));
}
