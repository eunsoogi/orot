import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/deviceKeychain';
import '../../../test-support/mocks/ownedMemoryDatabase';
import { reportRoutes } from '../../aiFeatures/integration/testSupport/reportRoutes';
import { conversationIntentRequests } from '../../aiFeatures/integration/conversationIntent';
import { restoreConversationTask } from '../conversationTaskVersions';
import { isPossibilityReport } from '../conversationReportPresentation';
import {
  freshPossibilityCompletionTask,
  freshPossibilityMeasuredEvidenceTask,
} from '../freshConversationTask';
import {
  routeEntries,
  runPossibilityOnRoute,
} from '../testSupport/possibilityAllRoutesFixture';

jest.setTimeout(90_000);
afterEach(() => jest.restoreAllMocks());

test.each(
  reportRoutes.flatMap(route =>
    routeEntries.map(entry => [route, entry] as const),
  ),
)(
  '%s via %s keeps a partial answer as a conversation-only reply without format error',
  async (route, entry) => {
    const { outcome, stored } = await runPossibilityOnRoute(
      route,
      entry,
      'partial',
    );
    expect(outcome).toMatchObject({
      status: 'answer',
      possibilityPartial: true,
    });
    expect(stored?.possibilityConversationOnly).toBe(true);
    expect(stored?.possibilityOriginal).toBeUndefined();
    expect(stored?.possibilityOverviewOriginal).toBeUndefined();
  },
);

test.each(
  reportRoutes.flatMap(route =>
    routeEntries.map(entry => [route, entry] as const),
  ),
)(
  '%s via %s completes a report identically when literature search is unavailable',
  async (route, entry) => {
    const { outcome, stored } = await runPossibilityOnRoute(
      route,
      entry,
      'outage',
    );
    expect(outcome).toMatchObject({ status: 'answer' });
    expect(stored?.possibilityOriginal).toBeDefined();
    expect(stored?.possibilityConversationOnly).toBeUndefined();
  },
);

test('an explicit PubMed typed request still fails when literature search is unavailable', async () => {
  const { outcome, stored } = await runPossibilityOnRoute(
    'anthropic-api',
    'typed',
    'explicit-pubmed',
  );
  expect(outcome.status).toBe('failure');
  expect(stored).toBeNull();
});

test.each(routeEntries)(
  'a complete answer citing a public web page via %s saves with display proof and renders after reopen',
  async entry => {
    const { outcome, stored, shownOnScreen } = await runPossibilityOnRoute(
      'openai-api-responses',
      entry,
      'web',
    );
    expect(outcome).toMatchObject({
      status: 'answer',
      committedOverviewPossibilityOriginal: true,
    });
    expect(stored?.possibilityOriginal).toBeUndefined();
    expect(stored?.possibilityOverviewOriginal).toBeDefined();
    expect(stored?.possibilityConversationOnly).toBeUndefined();
    expect(stored && isPossibilityReport(stored)).toBe(true);
    expect(shownOnScreen).toBe(true);
  },
);

test('saved v78 checkpoints keep their exact schema without completion while v78-completion adds it', () => {
  const restored78 = restoreConversationTask({
    taskType: 'grounded_rag_conversation',
    taskVersion: '78',
  });
  const restoredNew = restoreConversationTask({
    taskType: 'grounded_rag_conversation',
    taskVersion: '78-completion',
  });
  expect(restored78).toBe(freshPossibilityMeasuredEvidenceTask);
  expect(restoredNew).toBe(freshPossibilityCompletionTask);
  const reqInput = {
    request: conversationIntentRequests.possibilities,
    context: { intent: 'possibilities', explicitPossibilityChoice: true },
    evidence: { items: [], coverage: [], conflicts: [] },
  };
  const schema78 = restored78!.createResultSchema!(reqInput);
  const schemaNew = restoredNew!.createResultSchema!(reqInput);
  expect(
    (schema78.properties as Record<string, unknown>).completion,
  ).toBeUndefined();
  expect((schemaNew.properties as Record<string, unknown>).completion).toEqual(
    expect.objectContaining({ enum: ['complete', 'partial'] }),
  );
});
