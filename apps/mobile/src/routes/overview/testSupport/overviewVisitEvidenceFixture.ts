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
  const { provider, requests } = makeProvider([
    ...(positiveSeed ? [] : [lookup]),
    clarification,
    suggestionOutput(question),
  ]);
  const { selection, option } = selectedOption(
    provider,
    remote ? 'selected-context-remote' : 'on-device',
  );
  return { provider, requests, selection, option };
}

/** Seam for the unavailable host-native opener; captures actual read attempts
 * without replacing the Visit graph, save route, or SQLite source registry. */
export function installOverviewVisitEvidenceContext(
  f: Awaited<ReturnType<typeof visitHealthFixture>>,
  failRead: boolean,
  positiveSeed: boolean,
) {
  const row = f.prepared.appointment;
  const tool = f.prepared.healthContextTool!;
  const ownerTool = f.prepared.overviewHealthContextTool!;
  const read = jest.fn((request: Parameters<typeof tool.search>[0]) =>
    failRead
      ? Promise.reject(new Error('Synthetic local database read failed'))
      : (positiveSeed ? ownerTool : tool).search(request),
  );
  type Source = Extract<
    Awaited<ReturnType<typeof prepareUpcomingVisitQuestionContext>>,
    { status: 'ready' }
  >;
  const source: Source = {
    ...f.prepared,
    healthContextTool: positiveSeed ? tool : { ...tool, search: read },
    overviewHealthContextTool: positiveSeed
      ? { ...ownerTool, search: read }
      : ownerTool,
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

  return read;
}
