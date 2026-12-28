import { conversationIntentRequests } from '../../aiFeatures/integration/conversationIntent';
import {
  freshRoutedPossibilityVersion,
  routedRecoveredCitationOverviewVersion,
} from '../routedPossibilityVersions';

type Route = NonNullable<Parameters<typeof freshRoutedPossibilityVersion>[1]>;

test('only a fresh, exact app-owned Overview request whose model declares retireToolCallback receives V108', () => {
  const fixed = {
    fixedOverviewPossibility: true,
    entryIntent: 'possibilities',
    explicitPossibilityChoice: true,
    question: conversationIntentRequests.possibilities,
    previousMessages: [],
    workflow: {
      provider: { retireToolCallback: async () => 'drained' },
      execution: { remoteProcessing: false },
    },
  } as unknown as Route;
  const remoteWithRetire = {
    ...fixed,
    workflow: {
      ...fixed.workflow,
      execution: { ...fixed.workflow.execution, remoteProcessing: true },
    },
  };
  expect(freshRoutedPossibilityVersion('82', fixed)).toBe(
    routedRecoveredCitationOverviewVersion,
  );
  expect(freshRoutedPossibilityVersion('82', remoteWithRetire)).toBe(
    routedRecoveredCitationOverviewVersion,
  );

  const nonFixed = { ...fixed, fixedOverviewPossibility: false };
  const typed = {
    ...fixed,
    authoredCurrentRequest: true,
    typedPossibilityReport: true,
  };
  const withoutRetire = {
    ...fixed,
    workflow: {
      ...fixed.workflow,
      provider: {},
    },
  } as unknown as Route;
  const publicEvidence = {
    ...fixed,
    publicEvidence: { items: [], coverage: [], conflicts: [] },
  };
  const followUp = {
    ...fixed,
    priorDialogueSummary: 'synthetic history exists',
  };
  const otherQuestion = { ...fixed, question: '합성 별도 요청' };
  for (const input of [
    undefined,
    nonFixed,
    typed,
    withoutRetire,
    publicEvidence,
    followUp,
    otherQuestion,
  ])
    expect(freshRoutedPossibilityVersion('82', input)).toBe(
      '82-alias-correction',
    );
  expect(freshRoutedPossibilityVersion('83', fixed)).toBe('92');
  expect(freshRoutedPossibilityVersion('80', fixed)).toBe(
    '80-alias-correction',
  );
});
