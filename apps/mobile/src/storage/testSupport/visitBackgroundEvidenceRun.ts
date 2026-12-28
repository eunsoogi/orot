import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import {
  join,
  mkdtempSync,
  rmSync,
  tmpdir,
} from '../../../../../packages/storage/__tests__/sourceEvidenceTestSupport';
import { prepareBorrowedDatabase } from '../../../test-support/withMigratedDatabase';
import { appointment } from '../../agent/visitQuestions/testSupport/persistenceFixtures';
import { captureConversationVisitCandidates } from '../../aiFeatures/integration/captureConversationVisitCandidates';
import { createConversationArtifactDiscovery } from '../../aiFeatures/integration/conversationArtifactDiscovery';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { prepareConversationVisitTarget } from '../../aiFeatures/integration/conversationVisitTarget';
import { carriedTurnReportKind } from '../../carriedSummary/carriedTurnReportKind';
import { loadTurnReport } from '../../carriedSummary/savedReports';
import { materializeConversationAnswer } from '../../ragConversation/materializeConversationAnswer';
import { bindArchivedVisitBookmark } from '../archivedVisitBookmarkIdentity';
import { readCarriedTurn } from '../carriedSummaryTurns';
import { createConversationArtifactStorage } from '../conversationArtifactStorage';
import { createSavedVisitQuestionReferences } from '../savedVisitQuestionReferences';
import {
  buildVisitQuestionCandidates,
  buildVisitTestLocalData,
  readPriorAiResultsInPagesOfEight,
  seedPriorAiResultsForVisit,
  VISIT_CREATED_AT,
  VISIT_SESSION_ID,
  VISIT_TURN_ID,
} from './visitBackgroundEvidenceFixture';

/** Start and append a captured Visit Questions turn in synthetic SQLite storage. */
export async function appendCapturedVisitTurn(input: {
  readonly storage: ReturnType<typeof createConversationArtifactStorage>;
  readonly captured: Awaited<
    ReturnType<typeof captureConversationVisitCandidates>
  >;
  readonly createdAt?: string;
}) {
  const createdAt = input.createdAt ?? VISIT_CREATED_AT;
  await input.storage.startRequest({
    id: VISIT_TURN_ID,
    sessionId: VISIT_SESSION_ID,
    sessionVersion: 0,
    question: '진료 질문을 준비해 주세요',
    createdAt,
  });
  const materialized = materializeConversationAnswer(
    {
      question: '진료 질문을 준비해 주세요',
      answer: '진료 질문을 준비했어요.',
      providerId: 'synthetic-provider',
      modelId: 'synthetic-model',
      sources: input.captured.sources,
      citations: [],
      visitQuestions: {
        appointmentId: appointment.id,
        source: input.captured.source,
        candidates: input.captured.candidates,
      },
    },
    {
      storage: input.storage,
      turnId: VISIT_TURN_ID,
      sessionId: VISIT_SESSION_ID,
      createdAt,
      sessionVersion: 0,
    },
    createdAt,
    {},
    {},
  );
  await input.storage.append(materialized);
  return materialized;
}

/** Persist a Visit Questions turn with N prior AI results read in pages of 8, then reopen from disk. */
export async function prepareAndPersistVisitTurn(input: {
  count: number;
  questionCount: number;
  paddingLength?: number;
}) {
  const dir = mkdtempSync(join(tmpdir(), 'orot-visit-bg-'));
  const dbPath = join(dir, 'records.sqlite');
  let connection = openSqliteTestDatabase(dbPath);
  const signal = new AbortController().signal;
  try {
    await prepareBorrowedDatabase(connection.database);
    const seeded = await seedPriorAiResultsForVisit(
      connection.database,
      input.count,
      input.paddingLength ?? 0,
    );
    const registry = new LocalEvidenceReferenceRegistry();
    const { background, registerSource } =
      await readPriorAiResultsInPagesOfEight({
        database: connection.database,
        storage: seeded.storage,
        data: seeded.data,
        registry,
        expectedCount: input.count,
      });
    const target = await prepareConversationVisitTarget({
      data: seeded.data,
      registry,
      appointmentId: appointment.id,
      signal,
    });
    expect(target).not.toBeNull();
    const candidates = buildVisitQuestionCandidates(
      seeded.citationItems,
      background,
      input.questionCount,
    );
    const captured = await captureConversationVisitCandidates({
      target: target!,
      candidates,
      validate: async () => true,
      register: registerSource,
      registry,
      signal,
    });
    const materialized = await appendCapturedVisitTurn({
      storage: seeded.storage,
      captured,
    });
    const raw = String(
      (
        await connection.database.execute(
          'SELECT result_json FROM conversation_artifacts WHERE id = ?',
          [VISIT_TURN_ID],
        )
      ).rows[0]?.result_json,
    );
    connection.close();

    // Reopen from disk to simulate app restart.
    connection = openSqliteTestDatabase(dbPath);
    const reopenedStorage = createConversationArtifactStorage(
      connection.database,
    );
    const [presentation] = await reopenedStorage.readSessionPresentationMany(
      VISIT_SESSION_ID,
      0,
      [VISIT_TURN_ID],
    );
    const bookmark =
      presentation &&
      'archivedVisitBookmark' in presentation &&
      presentation.archivedVisitBookmark;
    const refs = createSavedVisitQuestionReferences(
      connection.database,
      async () => {},
      () => true,
    );
    const marker = bookmark
      ? bindArchivedVisitBookmark(bookmark, 0)
      : undefined;
    const preview = marker
      ? await refs.readArchivedVisitBookmarkPreview({
          marker,
          lease: { id: VISIT_SESSION_ID, version: 0 },
          current: () => true,
        })
      : null;

    const reopenedData = buildVisitTestLocalData(
      connection.database,
      reopenedStorage,
    );
    const discovery = createConversationArtifactDiscovery({
      database: connection.database,
      storage: reopenedStorage,
      registry: new LocalEvidenceReferenceRegistry(),
      data: reopenedData,
    });
    const modelRead = await discovery.readForModel(VISIT_TURN_ID, signal);
    const carriedTurn = await readCarriedTurn(
      connection.database,
      VISIT_TURN_ID,
    );
    const carriedKind = carriedTurn
      ? carriedTurnReportKind(carriedTurn)
      : undefined;
    const carriedReport = carriedTurn
      ? await loadTurnReport(connection.database, carriedTurn)
      : undefined;

    return {
      raw,
      bookmark,
      preview,
      modelRead,
      carriedKind,
      carriedReport,
      candidates: materialized.visitQuestions!.candidates,
      database: connection.database,
      reopenedStorage,
      refs,
      close: () => {
        connection.close();
        rmSync(dir, { recursive: true, force: true });
      },
    };
  } catch (error) {
    connection.close();
    rmSync(dir, { recursive: true, force: true });
    throw error;
  }
}
