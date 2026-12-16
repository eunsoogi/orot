import { VisitQuestionCreateSchema } from '@orot/domain';
import { createRecordRepository, runMigrations } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { createRecursiveArtifactChain } from '../../storage/testSupport/generatedArtifactChain';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { fingerprint } from '../../aiFeatures/integration/evidenceUtils';
import type { AiFeatureLocalData } from '../../aiFeatures/integration/localData';
import { localData } from '../../aiFeatures/integration/testSupport/featureServiceFixtures';
import { currentCanonicalEvidenceOwner } from '../../storage/canonicalEvidenceOwner';
import { isCurrentLocalRecordRepository } from '../../storage/secureDatabase';
import { loadSavedVisitQuestionState } from '../../aiFeatures/integration/savedVisitQuestions';
import { deferSavedVisitSourceData } from '../deferSavedVisitSourceData';
import { readSelected } from '../readSelectedGeneratedReport';

// Isolate the Visit branch without replacing the selected reader, Visit loader or SQL storage.
jest.mock('../savedHealthSummaryDetail', () => ({}));
jest.mock('../conversationReportEvidence', () => ({}));
jest.mock('../savedPossibilityDisplay', () => ({}));
jest.mock('../summaryDetail', () => ({}));
jest.mock('../../aiFeatures/integration/symptomSummaryPersistence', () => ({}));
jest.mock(
  '../../aiFeatures/integration/conversationDailyReportText',
  () => ({}),
);
jest.mock('../../storage/dailyReportArtifactValidation', () => ({}));
jest.mock('../../aiFeatures/integration/restoreResearchSource', () => ({}));
jest.mock(
  '../../aiFeatures/integration/restoreConversationSummarySource',
  () => ({}),
);
jest.mock('../../storage/canonicalEvidenceOwner');
jest.mock('../../storage/secureDatabase', () =>
  require('../../../test-support/secureDatabaseMock').secureDatabaseMock(
    'isCurrentLocalRecordRepository',
  ),
);
test('generated Visit body reads lazily, rejects an unproven link revision and withdraws after a committed source edit', async () => {
  const connection = openSqliteTestDatabase(':memory:');
  try {
    await runMigrations(connection.database);
    const { conversations } = await createRecursiveArtifactChain(
      connection.database,
    );
    const parent = await conversations.read('parent-turn');
    if (!parent) throw new Error('Missing stored conversation');
    const records = createRecordRepository(connection.database);
    await records.put(
      'visit_question',
      VisitQuestionCreateSchema.parse({
        id: 'question',
        effectiveAt: '2035-06-02T09:30:00.000Z',
        recordedAt: '2026-10-07T00:00:00.000Z',
        ingestedAt: '2026-10-07T00:00:00.000Z',
        provenance: { origin: 'derived', sourceRecordIds: ['appointment'] },
        reviewState: {
          status: 'reviewed',
          reviewerId: 'local-user',
          reviewedAt: '2026-10-07T00:00:00.000Z',
        },
        questionText: '이전 대화를 확인할까요?',
        rationale: '저장된 대화의 내용을 확인해요.',
        priority: 'routine',
        evidenceSpanIds: [],
        appointmentId: 'appointment',
        position: 1,
        generatedArtifactSources: [
          {
            kind: 'generated_conversation',
            type: 'conversation_turn',
            id: 'parent-turn',
            revision: fingerprint(parent),
          },
        ],
      }),
    );
    let owned = true;
    jest
      .mocked(currentCanonicalEvidenceOwner)
      .mockImplementation(() => (owned ? connection.database : undefined));
    jest
      .mocked(isCurrentLocalRecordRepository)
      .mockImplementation(candidate => owned && candidate === records);
    type Discovery = Awaited<
      ReturnType<
        NonNullable<AiFeatureLocalData['conversationArtifactDiscovery']>
      >
    >;
    let viewerRevision: string | undefined;
    const discover = jest.fn(
      async (_registry: LocalEvidenceReferenceRegistry) =>
        ({
          read: async (id: string, signal: AbortSignal) => {
            if (signal.aborted || !owned) return null;
            const result = await conversations.read(id);
            if (!result) return null;
            return {
              metadata: { revision: viewerRevision ?? fingerprint(result) },
              content: result,
              sourceStatus: 'current',
              sources: [],
            };
          },
        }) as Discovery,
    );
    const data: AiFeatureLocalData = {
      ...localData([]).data,
      isCurrentDatabase: () => owned,
      conversationArtifactDiscovery: discover,
    };
    const openViewer = jest.fn(async () => data);
    const row = {
      kind: 'visit_questions',
      origin: 'visit',
      key: 'visit:appointment',
      id: 'appointment',
      createdAt: '2026-10-07T00:00:00.000Z',
      unavailable: false,
    } as const;
    const read = (signal: AbortSignal) =>
      readSelected(connection.database, row, signal, {
        data: openViewer,
        records: async () => records,
      });
    const detail = await read(new AbortController().signal);
    expect(detail?.visitQuestions).toEqual([
      {
        id: 'question',
        questionText: '이전 대화를 확인할까요?',
        rationale: '저장된 대화의 내용을 확인해요.',
        priority: 'routine',
      },
    ]);
    expect(detail?.paragraphs).toEqual([]);
    expect(openViewer).not.toHaveBeenCalled();
    expect(discover).not.toHaveBeenCalled();

    // The Records card does not own a source viewer. Exercise the common
    // link owner separately and verify the stored identity on demand.
    const registry = new LocalEvidenceReferenceRegistry();
    const signal = new AbortController().signal;
    const state = await loadSavedVisitQuestionState({
      appointmentId: row.id,
      records,
      registry,
      sourceData: deferSavedVisitSourceData({
        database: connection.database,
        records,
        current: () => owned,
        open: openViewer,
      }),
    });
    if (state.status !== 'ready') throw new Error('Expected saved questions');
    expect(openViewer).not.toHaveBeenCalled();
    const source = state.questions[0]?.generatedArtifactContext?.[0];
    if (!source) throw new Error('Expected a stored generated source');
    expect(
      await registry.readSource(source, signal, 'saved-source'),
    ).toMatchObject({
      status: 'available',
    });
    // A linked-source tap reads and then independently revalidates its evidence.
    expect(openViewer).toHaveBeenCalledTimes(2);

    // A viewer that can no longer reproduce the pinned revision cannot change
    // the saved wording; it may only deny the link. No durable withdrawal occurred.
    viewerRevision = 'different-viewer-revision';
    expect(await read(signal)).toEqual(detail);
    expect(openViewer).toHaveBeenCalledTimes(2);
    expect(await registry.readSource(source, signal, 'saved-source')).toEqual({
      status: 'changed',
    });
    expect(openViewer.mock.calls.length).toBeGreaterThan(2);
    openViewer.mockClear();

    owned = false;
    expect(await read(signal)).toBeNull();
    expect(await registry.readSource(source, signal, 'saved-source')).toEqual({
      status: 'unavailable',
    });
    expect(openViewer).not.toHaveBeenCalled();
    owned = true;
    expect(await read(signal)).toEqual(detail);

    // A true storage rewrite, unlike the viewer mismatch, triggers the
    // existing typed parent withdrawal and revokes the dependent question.
    await connection.database.execute(
      "UPDATE conversation_artifacts SET result_json=json_set(result_json,'$.answer','Updated synthetic parent') WHERE id='parent-turn'",
    );
    const { rows } = await connection.database.execute(
      "SELECT id FROM conversation_invalid_parents WHERE id='parent-turn'",
    );
    expect(rows).toEqual([{ id: 'parent-turn' }]);
    expect(await records.list('visit_question')).toEqual([]);
    expect(await read(new AbortController().signal)).toBeNull();
    expect(openViewer).not.toHaveBeenCalled();
  } finally {
    jest.mocked(currentCanonicalEvidenceOwner).mockReset();
    jest.mocked(isCurrentLocalRecordRepository).mockReset();
    connection.close();
  }
});
