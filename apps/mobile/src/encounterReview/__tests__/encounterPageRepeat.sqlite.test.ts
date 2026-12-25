import { connectResponsesAccount } from '../../providers/openAiResponses/testSupport/connectedResponsesAccount';
import {
  chosen,
  withRecordings,
} from '../../aiFeatures/integration/testSupport/selectedRecordingSqliteFixture';
import { selectedTextProvider } from '../../providers/testSupport/selectedTextProvider';
import type { ToolCall } from '@orot/model-runtime';
import type { CutReply } from '../../aiFeatures/integration/testSupport/cutReply';
import {
  createReportModel,
  reportRoutes,
  type ReportRoute,
} from '../../aiFeatures/integration/testSupport/reportRoutes';
import {
  call,
  candidates,
  selectedText,
  transcript,
  transcriptRead,
} from '../../conversationTools/testSupport/recordingReviewFixtures';
import { chatGPTPlanEncounterPage } from '../chatGPTPlanEncounterPage';
import { selectedPlanPageNativeOwner } from '../chatGPTPlanNativePageOwner';
import { encounterPageModel } from '../encounterPageModel';

const recordingData = jest.requireMock<
  typeof import('../../conversationTools/recordingReviewData')
>('../../conversationTools/recordingReviewData');
connectResponsesAccount();
afterEach(() => jest.restoreAllMocks());

const cut: CutReply = { cut: 'output', text: '{"type":"result","value":{"ca' };
const read = call(transcriptRead).toolCalls[0]!;
const done = candidates('Synthetic').text;
type Reply = string | ToolCall | CutReply;

/** The dedicated native owner of a page on the plan. It keeps no text of a cut reply. */
function planOwner(replies: readonly Reply[]) {
  const bodies: string[] = [];
  const native = selectedPlanPageNativeOwner({
    supportsSelectedEncounterPageOwnerV1: true,
    hasSelectedEncounterPageIssuer: async () => true,
    prepareSelectedEncounterPage: async (entry: unknown) =>
      'page-' + bodies.push(JSON.stringify(entry)),
    armSelectedEncounterPage: async () => true,
    retireSelectedEncounterPage: async () => null,
    completeSelectedEncounterPage: async () => {
      const reply = replies[bodies.length - 1]!;
      return typeof reply === 'object' && 'cut' in reply
        ? { cut: true }
        : reply;
    },
  })!;
  return { native, bodies };
}

/** Reads one transcript page and returns the outcome and every request. */
async function readPage(route: ReportRoute, replies: readonly Reply[]) {
  const authorize = jest.fn(async () => 'authorized' as const);
  const consent = {
    authorize,
    isAuthorizationCurrent: () => true,
    subscribeAuthorizationInvalidation: () => () => {},
  };
  const model = await createReportModel(route, (_, index) => replies[index]!);
  const plan = planOwner(replies);
  const viaPlan = route === 'chatgpt-plan';
  const selected = selectedTextProvider(
    model.provider,
    model.remote,
    model.modelId,
  );
  const page = { sourceId: chosen, executionId: 'synthetic-run', consent };
  const extract = viaPlan
    ? chatGPTPlanEncounterPage({
        ...page,
        selected,
        current: () => true,
        native: plan.native,
      })
    : encounterPageModel({ ...page, selected, selectionCurrent: () => true });
  const outcome = await extract!(
    transcript(),
    0,
    async () => true,
    new AbortController().signal,
  ).then(
    found => found.map(({ kind }) => kind),
    () => 'failed',
  );
  return {
    outcome,
    bodies: viaPlan ? plan.bodies : model.bodies,
    pending: model.pendingCalls(),
    authorized: authorize.mock.calls.length,
    remote: model.remote,
  };
}

describe.each(reportRoutes)('a transcript page with %s', route => {
  test('is asked for once more after a cut reply', () =>
    withRecordings(async data => {
      jest
        .spyOn(recordingData, 'openRecordingReviewData')
        .mockResolvedValue(data);
      const run = await readPage(route, [cut, done]);
      expect(run).toMatchObject({ outcome: ['plan'], pending: 0 });
      expect(run.bodies).toHaveLength(2);
      expect(run.bodies[1]).toBe(run.bodies[0]);
      expect(run.authorized).toBe(run.remote ? 2 : 0);
    }));

  test('is never asked for a third time', () =>
    withRecordings(async data => {
      jest
        .spyOn(recordingData, 'openRecordingReviewData')
        .mockResolvedValue(data);
      const run = await readPage(route, [cut, cut, done]);
      expect(run).toMatchObject({ outcome: 'failed', pending: 0 });
      expect(run.bodies).toHaveLength(2);
    }));

  test('reads the transcript after its second request', () =>
    withRecordings(async data => {
      jest
        .spyOn(recordingData, 'openRecordingReviewData')
        .mockResolvedValue(data);
      const run = await readPage(route, [cut, read, done]);
      expect(run).toMatchObject({ outcome: ['plan'], pending: 0 });
      expect(run.bodies).toHaveLength(3);
      expect(run.bodies[1]).toBe(run.bodies[0]);
      expect(run.bodies[2]).toContain(selectedText);
      expect(run.bodies[2]).not.toBe(run.bodies[1]);
    }));
});
