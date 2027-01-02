import { sourcesOpen } from '../../aiFeatures/integration/testSupport/sourcesOpen';
import { createConversationToolBundle } from '../conversationToolBundle';
import { toolCallingModel } from '../testSupport/toolCallingModel';
import { readPreparedVisitToolSource } from '../preparedVisitToolSource';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { createResearchInputTracker } from '../../aiFeatures/integration/researchInputTracker';
import { localData } from '../../aiFeatures/integration/testSupport/featureServiceFixtures';

jest.mock('../preparedVisitToolSource', () => ({
  readPreparedVisitToolSource: jest.fn(),
}));

test('the ordinary shared artifact catalog offers the exact prepared facet to its current composer only', async () => {
  const registry = new LocalEvidenceReferenceRegistry();
  const turn = new AbortController();
  const data = {
    ...localData([]).data,
    conversationArtifactDiscovery: jest.fn(),
  };
  const prepared = jest.mocked(readPreparedVisitToolSource);
  const content =
    'prepared_visit_questions: {"questions":["Synthetic candidate"]}';
  const live = { current: true, open: true };
  const revalidate = jest.fn(async () => live.current);
  const detail = {
    metadata: {
      id: 'private-owned-turn',
      revision: 'fixture-revision',
      type: 'conversation_turn' as const,
      originFeature: 'record_conversation',
      originSession: 'fixture-session',
      createdAt: '2035-01-13T12:00:00.000Z',
      eventTime: null,
      providerId: 'inert',
      modelId: 'inert',
      completion: 'complete' as const,
      review: 'unreviewed' as const,
    },
    content: {
      question: 'Synthetic prompt',
      answer: 'Historical body, not the fact',
    },
    sources: [],
    sourceStatus: 'current' as const,
  };
  prepared.mockResolvedValue({
    prepared: { content, revalidate },
    current: () => live.current,
    detail,
    discovery: {
      read: async () => detail,
      readForModel: async () => (live.open ? detail : null),
      openSaved: async () => ({ status: 'missing' }),
    },
  });
  const getTool = (owner: boolean) =>
    createConversationToolBundle({
      selected: toolCallingModel,
      data,
      registry,
      publicSearchSucceeded: false,
      observer: {
        inputOrigin: 'composer',
        preparedVisitReceipt: { select: jest.fn(), openProtection: jest.fn() },
      },
      researchInputs: createResearchInputTracker(registry),
      ...(owner
        ? {
            preparationOwner: {
              operationRunId: 'current',
              signal: turn.signal,
            },
          }
        : {}),
    }).tools.find(tool => tool.id === 'local-conversation-artifacts')!;
  const input = {
    query: 'What questions are prepared?',
    view: 'prepared_visit_questions',
  };
  expect(getTool(false).parseInput(input)).toBeUndefined();
  const tool = getTool(true);
  expect(tool.parseInput(input)).toEqual(input);
  expect(tool.parseInput({ ...input, cursor: 'not-allowed' })).toBeUndefined();
  const request = {
    input,
    signal: turn.signal,
    operationRunId: 'current',
    operationKey: 'visit',
    allowedScope: { sourceKinds: ['generated_artifact' as const] },
    resultLimit: 1,
    maxPayloadBytes: 4096,
  };
  await tool.search({ ...request, operationRunId: 'retired' });
  await tool.search({
    ...request,
    allowedScope: { sourceKinds: ['personal_record'] },
  });
  expect(prepared).not.toHaveBeenCalled();
  const result = await tool.search(request);
  if ('status' in result) throw Error('Expected an admitted generated fact.');
  expect(result.items.map(value => value.content)).toEqual([content]);
  expect(JSON.stringify(result)).not.toContain('private-owned-turn');
  const sendable = () => sourcesOpen(registry, result.items, turn.signal);
  expect(await sendable()).toBe(true);
  // The answer closed for models while it stays on the screen (#4624).
  live.open = false;
  expect(await sendable()).toBe(false);
  live.open = true;
  live.current = false;
  expect(await sendable()).toBe(false);
});
