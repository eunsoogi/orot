import '../../../../test-support/mocks/conversationExecution';
import '../../../../test-support/mocks/localAndMemoryStorage';
import { VisitQuestionCreateSchema } from '@orot/domain';
import {
  join,
  mkdtempSync,
  rmSync,
  tmpdir,
} from '../../../../../../packages/storage/__tests__/sourceEvidenceTestSupport';
import { healthContextFixture } from '../../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';
import { openLocalAgentMemory } from '../../../memory/localAgentMemory';
import { generated } from '../../../storage/testSupport/savedResearchOverOneRecord';
import { localEvidenceFingerprint } from '../evidence';
import { prepareVisitQuestionContext } from '../evidenceService';
import { prepareUpcomingVisitQuestionContext } from '../localContext';
import { loadSecureDatabaseModule } from '../secureDatabaseLoader';
import { visitHealthFixture } from '../testSupport/healthContextFixture';
import { appointment, now } from '../testSupport/persistenceFixtures';
import { everyRead, readsOf, wording } from '../testSupport/reviewMemoryReads';

jest.mock('../../../memory/localAgentMemory', () => ({
  openLocalAgentMemory: jest.fn(),
  openLocalAgentMemoryStore: jest.fn(async () => undefined),
}));
jest.mock('../../../memory/localMemoryProvider', () => ({
  localMemoryProvider: () => ({}),
}));
jest.mock('../../../rag/localE5RagService', () => ({
  openLocalE5RagService: jest.fn(async () => ({})),
}));
jest.mock('../../localRecordQuery', () => ({
  openLocalRecordQueryService: jest.fn(async () => ({})),
}));
jest.mock('../secureDatabaseLoader', () => ({
  loadSecureDatabaseModule: jest.fn(),
}));
jest.mock('../evidenceService', () => {
  const actual = jest.requireActual('../evidenceService');
  return {
    ...actual,
    prepareVisitQuestionContext: jest.fn(actual.prepareVisitQuestionContext),
  };
});

/** The question rests on a health summary, so the memory step asks whether that
 * summary is closed, and the answer needs the catalog of saved answers. */
test('a save works before the catalog of saved answers exists, and the app prepares it', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'review-without-catalog-'));
  const path = join(directory, 'records.sqlite');
  const results = await healthContextFixture(undefined, path);
  await results.storage.append(results.saved);
  const f = await visitHealthFixture('measurements', path);
  const memory = await f.memory();
  // Only the date is synthetic: the app saves with the current time.
  jest.useFakeTimers({
    now: Date.parse(now),
    doNotFake: ['nextTick', 'queueMicrotask', 'setImmediate', 'setTimeout'],
  });
  try {
    const hasCatalog = async () =>
      (
        await f.database.execute(
          "SELECT 1 FROM sqlite_master WHERE name = 'conversation_artifacts'",
        )
      ).rows.length > 0;
    const { kind, id, revision } = generated(
      'generated_summary',
      results.saved.id,
      'symptom_summary',
      results.saved,
    );
    await f.records.put(
      'visit_question',
      VisitQuestionCreateSchema.parse({
        ...{ id: 'question', effectiveAt: appointment.effectiveAt },
        ...{ recordedAt: now, ingestedAt: now, position: 1 },
        provenance: { origin: 'derived', sourceRecordIds: [appointment.id] },
        reviewState: {
          ...{ status: 'reviewed', reviewerId: 'local-user', reviewedAt: now },
        },
        ...{ questionText: wording(0), rationale: '합성 이유예요.' },
        ...{ priority: 'routine', evidenceSpanIds: [] },
        kind: 'clarification',
        appointmentId: appointment.id,
        generatedArtifactSources: [
          { kind, id, revision, type: 'symptom_summary' },
        ],
      }),
    );
    const candidate = (n: number) => ({
      ...{ identity: { id: 'question' }, questionText: wording(n) },
      ...{ rationale: '합성 이유예요.', priority: 'routine' as const },
      ...{ kind: 'clarification' as const, citations: [] },
    });

    expect(await hasCatalog()).toBe(false);
    expect(await f.save({ memory, questions: [candidate(0)] })).toMatchObject({
      memoryStatus: 'saved',
    });
    expect(await hasCatalog()).toBe(false);
    expect(await readsOf(f.database, memory)).toEqual(everyRead('v0'));

    jest.mocked(loadSecureDatabaseModule).mockResolvedValue({
      openLocalStorage: async () => f.records,
      openLocalAgentMemoryDatabase: async () => f.database,
    } as never);
    jest.mocked(openLocalAgentMemory).mockResolvedValue(memory);
    jest.mocked(prepareVisitQuestionContext).mockResolvedValueOnce(f.prepared);
    const context = await prepareUpcomingVisitQuestionContext({
      ...{ now, maxEvidenceItems: 9 },
    });
    if (context.status !== 'ready') throw new Error('Not prepared.');
    const [saved] = await f.records.list('visit_question');
    const expected = {
      ...{ id: 'question', revision: localEvidenceFingerprint(saved!) },
    };
    jest.setSystemTime(Date.parse(now) + 60_000);
    const result = await context.saveReviewedQuestions(
      [
        {
          ...candidate(1),
          identity: { id: 'question', expectedRevision: expected.revision },
        },
      ],
      [expected],
    );
    expect(result).toMatchObject({ memoryStatus: 'saved', refused: [] });
    expect(await hasCatalog()).toBe(true);
    expect(await readsOf(f.database, memory)).toEqual(everyRead('v1'));
  } finally {
    jest.useRealTimers();
    await memory.close();
    f.close();
    results.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
