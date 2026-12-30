import { pairRows } from '../../../test-support/pairRows';
import '../../../test-support/mocks/memoryDatabase';
import { connectResponsesAccount } from '../../providers/openAiResponses/testSupport/connectedResponsesAccount';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { createHealthPatternToolSource } from '../../aiFeatures/integration/healthPatternSharedTools';
import { createRagConversationService } from '../../aiFeatures/integration/ragConversationService';
import { localData } from '../../aiFeatures/integration/testSupport/featureServiceFixtures';
import * as secureDatabase from '../../storage/secureDatabase';
import {
  createReportModel,
  reportRoutes,
  type ReportRoute,
} from '../../aiFeatures/integration/testSupport/reportRoutes';
import { appDataReads } from '../../conversationTools/appDataReads';
import { selectedTextProvider } from '../../providers/testSupport/selectedTextProvider';
import { savingGuidance } from '../savingGuidanceTask';
import { runRagConversationTurn } from '../service';
import {
  savedConversationNotes,
  type SavedConversationNotes,
} from '../testSupport/savedConversationNotes';

connectResponsesAccount();

const preference = 'For future replies, I prefer concise answers.';
const routine = '매일 피아노를 연습해요.';
const confirmed = '라일락 프로젝트의 데모는 매주 금요일이에요.';
// The app also keeps this one as a statement memory of the finished turn.
const both = '저는 매일 책을 읽어요.';
const notes = [preference, routine, confirmed, both];
const inBody = (body: string, text: string) =>
  body.split(JSON.stringify(text).slice(1, -1)).length - 1;

let store: SavedConversationNotes;
beforeEach(async () => {
  store = await savedConversationNotes();
  await store.automatic('reply-preferences', 'earlier', 'one', preference);
  await store.automatic('authored-routine', 'earlier', 'two', routine);
  await store.automatic('authored-routine', 'earlier', 'three', both);
  await store.confirmed('earlier', 'four', confirmed);
});
afterEach(() => store.close());

/** One turn of a later conversation through the production service. */
async function turn(
  route: ReportRoute,
  options: {
    readonly lookup?: boolean;
    readonly allow?: (request: unknown, sent: number) => boolean;
  } = {},
) {
  const { lookup = true, allow = () => true } = options;
  const model = await createReportModel(route, (_body, index) =>
    lookup && index === 0
      ? {
          id: 'read-notes',
          name: appDataReads.memory,
          arguments: { query: '내 습관과 계획' },
        }
      : JSON.stringify({
          type: 'result',
          value: {
            answerKind: 'conversation',
            answer: '네, 알겠어요.',
            a2uiFrames: [],
          },
          citations: [],
        }),
  );
  const authorize = jest.fn(async (request: unknown) =>
    allow(request, model.bodies.length)
      ? ('authorized' as const)
      : ('renewal_required' as const),
  );
  // The check of consulted sources opens the app's own database.
  jest
    .mocked(secureDatabase.openLocalAgentMemoryDatabase)
    .mockResolvedValue(store.database());
  const { data } = localData([]);
  const result = await createRagConversationService({
    selectedAi: async () =>
      selectedTextProvider(model.provider, model.remote, model.modelId),
    consent: { authorize },
    queryConsent: { authorize: async () => 'authorized' },
    externalEvidence: { search: async () => ({ status: 'empty' as const }) },
    loadLocalData: async () => ({ ...data, ...store.memoryPorts() }) as never,
    registry: new LocalEvidenceReferenceRegistry(),
    ragRunner: runRagConversationTurn,
  })('오늘 뭐 하면 좋을까요?', [], new AbortController().signal);
  return { result, bodies: model.bodies, authorize, remote: model.remote };
}

describe.each(reportRoutes)('%s', route => {
  test.each(
    pairRows(reportRoutes, ['saved by this build', 'left by an earlier build'])
      .filter(([own]) => own === route)
      .map(([, row]) => row),
  )(
    'a lookup in a later conversation returns every note once: %s',
    async origin => {
      if (origin === 'left by an earlier build') await store.forgetIndex();
      await store.reopen();
      await store.index();
      const { bodies, result } = await turn(route);
      expect(result.status).toBe('answer');
      expect(bodies).toHaveLength(2);
      expect(bodies.map(body => inBody(body, savingGuidance))).toEqual([1, 1]);
      // Nothing about a note is sent before the model asks for it.
      expect(notes.map(note => inBody(bodies[0]!, note))).toEqual([0, 0, 0, 0]);
      expect(notes.map(note => bodies[1]!.includes(note))).toEqual([
        true,
        true,
        true,
        true,
      ]);
      expect(bodies[1]!.split(both)).toHaveLength(2);
      expect(bodies.join()).not.toContain('conversation-local-memory:');
    },
  );

  test('a turn without the lookup carries no note', async () => {
    await store.index();
    const { bodies, result } = await turn(route, { lookup: false });
    expect(result.status).toBe('answer');
    for (const note of notes) expect(bodies.join()).not.toContain(note);
  });

  test('a note is not sent when the consent for saved memories is gone', async () => {
    await store.index();
    // The person withdraws the permission after the model asked for the lookup.
    const { bodies, remote } = await turn(route, {
      allow: (_request, sent) => sent === 0,
    });
    for (const note of notes) {
      expect(bodies[0]).not.toContain(note);
      if (remote) expect(bodies.join()).not.toContain(note);
    }
  });

  test('a deleted note and a note of a deleted conversation are not returned', async () => {
    await store.confirmed(
      'kept',
      'five',
      '수국 프로젝트는 다음 달에 시작해요.',
    );
    await store.index();
    const [entry] = (await store.notes()).filter(
      note => note.details === routine,
    );
    expect(await store.history().delete(entry!.id)).toBe(true);
    const first = await turn(route);
    expect(first.bodies[1]).not.toContain(routine);
    expect(first.bodies[1]).toContain(confirmed);

    await store.conversations().deleteSession('earlier');
    await store.reopen();
    await store.index();
    const later = await turn(route);
    for (const note of notes) expect(later.bodies.join()).not.toContain(note);
    expect(later.bodies[1]).toContain('수국 프로젝트는');
    // The person still sees and can delete the note they confirmed.
    expect((await store.notes()).map(note => note.details).sort()).toEqual(
      [confirmed, '수국 프로젝트는 다음 달에 시작해요.'].sort(),
    );
  });
});

test('Health Pattern Finder finds the same notes with its memory tool', async () => {
  await store.index();
  const { data } = localData([]);
  const { tools } = await createHealthPatternToolSource(
    async () => ({ ...data, ...store.memoryPorts() }) as never,
  )({
    selected: {
      provider: { id: 'synthetic', capabilities: { toolCalling: true } },
      remoteProcessing: true,
    },
    registry: new LocalEvidenceReferenceRegistry(),
  });
  const read = tools.find(tool => tool.id === appDataReads.memory)!;
  const found = await read.search({
    operationRunId: 'synthetic-run',
    operationKey: 'synthetic-key',
    input: { query: '내 습관과 계획' },
    allowedScope: { sourceKinds: [read.sourceKind] },
    resultLimit: 6,
    maxPayloadBytes: 65_536,
    signal: new AbortController().signal,
  });
  const text = JSON.stringify(found);
  for (const note of notes) expect(text.split(note)).toHaveLength(2);
});
