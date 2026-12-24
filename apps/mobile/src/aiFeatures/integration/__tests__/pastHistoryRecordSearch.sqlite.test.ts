import '../../../../test-support/mocks/localE5Backend';
import '../../../../test-support/mocks/ownedRepositories';
import { createBoundedVisitQuestionChunkBuilder } from '../../../agent/visitQuestions/boundedEvidenceChunks';
import { searchVisitQuestionEvidence } from '../../../agent/visitQuestions/evidenceSearch';
import { appDataReads } from '../../../conversationTools/appDataReads';
import { selectedTextProvider } from '../../../providers/testSupport/selectedTextProvider';
import { bindOwnedLiveConversationInvocation } from '../../../voiceConversation/ownedLiveConversationInvocation';
import { createDailyReportService } from '../dailyReportService';
import { toolsFor } from '../featureServiceExecution';
import { createAiFeatureServices } from '../featureServices';
import {
  createHealthPatternToolSource,
  healthPatternTimeRange,
} from '../healthPatternSharedTools';
import { openAiFeatureLocalData } from '../localData';
import {
  reportProvider,
  reportRequest,
} from '../testSupport/dailyReportFailureStageFixtures';
import { modelToolCall } from '../testSupport/healthPatternToolsFixture';
import {
  everything,
  expectWords,
  lookUp,
  nothing,
  pastHistoryQuery as query,
} from '../testSupport/pastHistoryLookup';
import {
  pastHistorySearchFixture,
  pastHistoryWords as words,
} from '../testSupport/pastHistorySearchFixture';
import { runTranscriptToolFlow } from '../testSupport/transcriptToolModelFixture';

const signal = new AbortController().signal;
let store: Awaited<ReturnType<typeof pastHistorySearchFixture>>;
beforeEach(async () => {
  store = await pastHistorySearchFixture();
});
afterEach(() => store.close());

const storedHistory = async () =>
  (await store.database.execute('SELECT * FROM manual_history_entries')).rows;

test('finds past health history with records of other kinds and rewrites no entry', async () => {
  const ids = await store.saveHistory();
  expect(ids).toEqual({
    typed: expect.stringMatching(/^manual-history-/),
    confirmed: expect.stringMatching(/^conversation-history:/),
  });
  const before = await storedHistory();
  const { data, registry } = await store.openTurn();
  const found = await lookUp(toolsFor(undefined, data, registry));
  expectWords(found.text, everything);
  expect(found.gaps).toEqual([]);
  expect(await storedHistory()).toEqual(before);
});

const askConversation = {
  ask: (services: ReturnType<typeof createAiFeatureServices>) =>
    services.sendRagMessage('합성 기록을 찾아 줘.', [], undefined, {
      inputOrigin: 'composer',
      suppressContextualOpening: true,
    }),
};
const flow = {
  createServices: createAiFeatureServices,
  query: { query },
  overrides: {
    loadLocalData: openAiFeatureLocalData,
    externalQueryConsent: { authorize: async () => 'denied' as const },
    externalEvidence: { search: async () => ({ status: 'empty' as const }) },
  },
};

describe.each([
  ['Conversation', askConversation],
  ['Disease Possibility', {}],
])('%s', (_feature, feature) => {
  test.each([
    ['an on-device model', {}],
    ['an external AI', { remote: true as const }],
  ])('sends the matching entries to %s', async (_model, model) => {
    await store.saveHistory();
    const { requests, transcriptReadAt } = await runTranscriptToolFlow({
      ...flow,
      ...feature,
      ...model,
    });
    // The answer of the lookup travels in the messages of the next request.
    const sent = (at: number) => JSON.stringify(requests[at]?.messages);
    expectWords(sent(transcriptReadAt), nothing);
    expectWords(sent(transcriptReadAt + 1), everything);
  });

  test('sends nothing to an external AI without agreement', async () => {
    await store.saveHistory();
    const { requests } = await runTranscriptToolFlow({
      ...flow,
      ...feature,
      remote: true,
      denied: true,
    });
    expect(requests).toEqual([]);
  });
});

test('Health Pattern Finder finds the entry dated inside the selected period', async () => {
  await store.saveHistory();
  const { registry } = await store.openTurn();
  const source = createHealthPatternToolSource(openAiFeatureLocalData);
  const { tools } = await source({
    selected: selectedTextProvider(reportProvider(), true),
    registry,
  });
  const found = await lookUp(
    tools,
    healthPatternTimeRange({
      fromInclusive: '2026-10-01T00:00:00.000Z',
      toExclusive: '2026-10-29T00:00:00.000Z',
      timeZone: 'UTC',
    }),
  );
  // An undated entry cannot be placed in the period, and the note is older.
  expectWords(found.text, { ...everything, confirmed: false, note: false });
  expect(found.gaps).toEqual([]);
});

test('the lookup of a voice call finds the entries when its index gets stored identities', async () => {
  await store.saveHistory();
  // The startup of a call hands over an index that still gets the aliases of
  // the turn. This covers only what the lookup returns without that gap.
  const { data, registry } = await store.openTurn();
  const call = bindOwnedLiveConversationInvocation({
    data,
    registry,
    current: () => true,
    permits: () => true,
    beforeRead: async () => true,
  })!;
  const found = await lookUp(call.tools);
  expectWords(found.text, everything);
  expect(found.gaps).toEqual([]);
});

test('Visit Questions keeps finding its own record kinds beside past health history', async () => {
  const search = async () => {
    const data = await openAiFeatureLocalData();
    const { batch } = await searchVisitQuestionEvidence({
      query,
      maxEvidenceItems: 8,
      sourceKind: 'personal_record',
      repository: store.records,
      rag: data.rag,
      buildChunks: createBoundedVisitQuestionChunkBuilder(async () => data),
      signal,
    });
    return batch.items.map(item => item.content).join('\n');
  };
  const before = await search();
  await store.saveHistory();
  const after = await search();
  expect(after).toBe(before);
  // Its lookup selects from the clinical record tables only.
  expectWords(after, { ...everything, confirmed: false, typed: false });
});

test('Daily Summary keeps answering from the records of its day beside past health history', async () => {
  await store.saveHistory();
  await store.records.put('symptom_entry', {
    id: 'synthetic-day-symptom',
    effectiveAt: '2035-01-01T01:00:00Z',
    recordedAt: '2035-01-01T01:00:00Z',
    ingestedAt: '2035-01-01T01:00:00Z',
    provenance: { origin: 'user_reported', sourceRecordIds: [] },
    reviewState: { status: 'unreviewed' },
    description: '합성 두통',
    status: 'active',
  });
  const base = reportProvider();
  const generate = jest
    .fn(base.generate.bind(base))
    .mockResolvedValueOnce(modelToolCall(appDataReads.personal, '합성 기록'));
  const provider = {
    kind: base.kind,
    id: base.id,
    displayName: base.displayName,
    capabilities: { ...base.capabilities, toolCalling: true },
    generate,
  };
  const result = await createDailyReportService({
    database: store.database,
    now: () => '2035-01-01T12:00:00Z',
    createRunId: () => 'synthetic-run',
    resolveSelected: async () => selectedTextProvider(provider, true),
    consent: { authorize: async () => 'authorized' },
  })(reportRequest());
  expect(result.status).toBe('completed');
  expect(generate.mock.calls[1]![0].messages.at(-1)).toMatchObject({
    role: 'tool',
    result: { items: [{ kind: 'symptom_entry' }] },
  });
  const sent = JSON.stringify(generate.mock.calls);
  expect(sent).not.toContain(words.confirmed);
  expect(sent).not.toContain(words.typed);
});
