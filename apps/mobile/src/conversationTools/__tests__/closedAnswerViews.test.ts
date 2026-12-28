import { loadLocalEntryPoint } from '../../../test-support/loadLocalEntryPoint';
import { localData } from '../../aiFeatures/integration/testSupport/featureServiceFixtures';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { prepareOwnedVisitQuestionFact } from '../../aiFeatures/integration/prepareOwnedVisitQuestionFact';
import { withOverviewPossibilityView } from '../overviewPossibilityView';

// Synthetic data only. Each view first asks whether a model may read the
// answer that it shows (#4624); a closed answer stays on the screen.
const appointment = { id: 'visit', startsAt: '2035-01-14T00:00:00.000Z' };
jest.mock('../../aiFeatures/integration/prepareOwnedVisitQuestionFact', () => ({
  prepareOwnedVisitQuestionFact: jest.fn(),
}));
jest.mock('../../routes/nextAppointment', () => ({
  selectNextAppointment: () => appointment,
}));
jest.mock('../../storage/secureDatabase', () => ({
  openLocalAgentMemoryDatabase: async () => ({}),
  isCurrentLocalAgentMemoryDatabase: () => true,
  openLocalAppointmentRepository: async () => ({ list: async () => [] }),
  openLocalStorage: async () => ({}),
}));

const { readPreparedVisitToolSource } = loadLocalEntryPoint<
  typeof import('../preparedVisitToolSource')
>('src/conversationTools/preparedVisitToolSource.ts');
const { signal } = new AbortController();
const createdAt = '2035-01-13T12:00:00.000Z';
const detail = {
  metadata: {
    id: 'turn',
    revision: 'r1',
    type: 'conversation_turn',
    createdAt,
  },
  content: { question: 'Synthetic question', answer: 'Synthetic answer' },
  sources: [],
  sourceStatus: 'current',
};
const content = 'Synthetic card';
function dataWith(closed: boolean) {
  const discovery = {
    read: jest.fn(async () => detail),
    readForModel: jest.fn(async () => (closed ? null : detail)),
  };
  const findIdentifiers = jest.fn(async () => []);
  const data = {
    ...localData([]).data,
    findIdentifiers,
    openConversationArtifactStorage: async () => ({}),
    conversationArtifactDiscovery: async () => discovery,
  } as never;
  return { data, findIdentifiers };
}

test.each([false, true])(
  'the Possibilities card is read for a model: closed %s',
  async closed => {
    const { data, findIdentifiers } = dataWith(closed);
    const registry = new LocalEvidenceReferenceRegistry();
    const tool = withOverviewPossibilityView(
      {
        id: 'local-conversation-artifacts',
        description: '',
        inputSchema: { type: 'object', properties: { query: {} } },
        parseInput: (input: unknown) => input,
        search: jest.fn(),
      } as never,
      {
        data,
        registry,
        operationRunId: 'current',
        current: () => true,
      } as never,
      async () =>
        ({
          content,
          stamp: { artifactId: 'turn', createdAt },
          revalidate: async () => true,
        }) as never,
    );
    const result = await tool.search({
      operationRunId: 'current',
      operationKey: 'card',
      input: { query: 'card', view: 'overview_possibility' },
      allowedScope: { sourceKinds: ['generated_artifact'] },
      resultLimit: 1,
      maxPayloadBytes: 65_536,
      signal,
    });
    if ('status' in result) throw new Error('Unexpected consent request.');
    expect(result.items.map(item => item.content)).toEqual(
      closed ? [] : [content],
    );
    expect(findIdentifiers).toHaveBeenCalledTimes(closed ? 0 : 1);
  },
);

test.each([false, true])(
  'the prepared Visit Questions are read for a model: closed %s',
  async closed => {
    jest.mocked(prepareOwnedVisitQuestionFact).mockResolvedValue({
      content,
      revalidate: async () => true,
    } as never);
    const source = await readPreparedVisitToolSource({
      data: dataWith(closed).data,
      registry: new LocalEvidenceReferenceRegistry(),
      receipt: {
        openProtection: () => async () => true,
        select: () => ({ turnId: 'turn', current: () => true }),
      } as never,
      signal,
      current: () => true,
    });
    expect(source?.detail).toEqual(closed ? undefined : detail);
  },
);
