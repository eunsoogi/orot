import type { visitHealthFixture } from '../../../agent/visitQuestions/testSupport/healthContextFixture';
import { prepareUpcomingVisitQuestionContext } from '../../../agent/visitQuestions/localContext';
import { defaultVisitQuestionRouteOperations } from '../../../aiFeatures/integration/visitQuestionsRouteOperations';
import { saveVisitQuestionRoute } from '../../../aiFeatures/integration/visitQuestionsRouteSave';
import { appDataReads } from '../../../conversationTools/appDataReads';
import { suggestionOutput } from '../../../agent/visitQuestions/testSupport/responseCorrectionFixtures';
import {
  makeProvider,
  selectedOption,
} from '../../../agent/visitQuestions/testSupport/workflowFixtures';
import { onDeviceReportRoute } from '../../../aiFeatures/integration/testSupport/onDeviceReportRoute';

const canonicalPrefetch = 'overview-visit-health-period';

const clarification = JSON.stringify({
  type: 'result',
  value: {
    status: 'needs_clarification',
    message: '진료 목표를 알려 주시겠어요?',
  },
  citations: [],
});
const lookup = JSON.stringify({
  text: '',
  toolCalls: [
    {
      id: 'overview-period-read',
      name: appDataReads.health,
      arguments: { topics: ['sleep'], detail: 'summary' },
    },
  ],
  finishReason: 'tool_calls',
});
export const question =
  '수면 중 깨어나는 변화는 다음 진료에서 어떻게 설명할까요?';

export function overviewVisitProvider(positiveSeed: boolean, remote: boolean) {
  const { provider: synthetic, requests } = makeProvider([
    ...(positiveSeed ? [] : [lookup]),
    clarification,
    // The stock button binds the already-validated question sources, not a model copy.
    suggestionOutput(question, positiveSeed ? [] : undefined),
  ]);
  const provider = remote ? synthetic : onDeviceReportRoute(synthetic);
  const { selection, option } = selectedOption(
    provider,
    remote ? 'selected-context-remote' : 'on-device',
  );
  return {
    provider,
    requests,
    selection,
    option,
  };
}

/** Observe ordinary and canonical reads without replacing the Visit graph,
 * save route or SQLite registry. Fail the accepted read, not its prefetch. */
export function installOverviewVisitEvidenceContext(
  f: Awaited<ReturnType<typeof visitHealthFixture>>,
  failCheckedRead: boolean,
) {
  const row = f.prepared.appointment;
  const tool = f.prepared.healthContextTool!;
  const ownerTool = f.prepared.overviewHealthContextTool!;
  const ordinaryRead = jest.fn(tool.search);
  const canonicalRead = jest.fn(
    (request: Parameters<typeof ownerTool.search>[0]) =>
      failCheckedRead && request.operationKey !== canonicalPrefetch
        ? Promise.reject(new Error('Synthetic local database read failed'))
        : ownerTool.search(request),
  );
  type Source = Extract<
    Awaited<ReturnType<typeof prepareUpcomingVisitQuestionContext>>,
    { status: 'ready' }
  >;
  const source: Source = {
    ...f.prepared,
    healthContextTool: { ...tool, search: ordinaryRead },
    overviewHealthContextTool: { ...ownerTool, search: canonicalRead },
    saveReviewedQuestions(
      questions,
      expectedSavedQuestions,
      generationCaveats,
      generationQuestionIds,
    ) {
      return f.save({
        questions,
        expectedSavedQuestions,
        generationCaveats,
        generationQuestionIds,
      });
    },
  };
  jest.mocked(prepareUpcomingVisitQuestionContext).mockResolvedValue(source);
  jest
    .spyOn(defaultVisitQuestionRouteOperations, 'loadAppointment')
    .mockImplementation(
      async () => (await f.records.get('appointment', row.id)) ?? null,
    );
  jest
    .spyOn(defaultVisitQuestionRouteOperations, 'save')
    .mockImplementation(input =>
      saveVisitQuestionRoute(input, async () => ({
        prepareUpcomingVisitQuestionContext,
      })),
    );

  return async (
    mode: 'populated' | 'empty' | 'remote generic empty' | 'read failed',
  ) => {
    if (mode === 'remote generic empty') {
      expect(ordinaryRead).toHaveBeenCalledTimes(1);
      expect(canonicalRead).not.toHaveBeenCalled();
      return;
    }
    expect(ordinaryRead).not.toHaveBeenCalled();
    expect(canonicalRead).toHaveBeenCalledTimes(mode === 'populated' ? 1 : 2);
    expect(canonicalRead.mock.calls[0]?.[0].operationKey).toBe(
      canonicalPrefetch,
    );
    if (mode !== 'populated')
      expect(canonicalRead.mock.calls[1]?.[0].operationKey).not.toBe(
        canonicalPrefetch,
      );
    if (failCheckedRead)
      await expect(canonicalRead.mock.results[1]?.value).rejects.toThrow(
        'Synthetic local database read failed',
      );
  };
}
