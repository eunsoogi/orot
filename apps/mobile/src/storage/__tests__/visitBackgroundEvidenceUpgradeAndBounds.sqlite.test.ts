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
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { prepareConversationVisitTarget } from '../../aiFeatures/integration/conversationVisitTarget';
import {
  archivedVisitBookmarkOriginal,
  bindArchivedVisitBookmark,
} from '../archivedVisitBookmarkIdentity';
import { createSavedVisitQuestionReferences } from '../savedVisitQuestionReferences';
import {
  buildVisitQuestionCandidates,
  readPriorAiResultsInPagesOfEight,
  seedPriorAiResultsForVisit,
  VISIT_CREATED_AT,
  VISIT_SESSION_ID,
  VISIT_TURN_ID,
} from '../testSupport/visitBackgroundEvidenceFixture';
import { prepareAndPersistVisitTurn } from '../testSupport/visitBackgroundEvidenceRun';

jest.setTimeout(60_000);

beforeEach(() => {
  jest
    .spyOn(Date, 'now')
    .mockReturnValue(Date.parse('2026-10-07T04:00:00.000Z'));
});
afterEach(() => {
  jest.restoreAllMocks();
});

test('reopens long >256K UTF-16 normalized 100-result turn', async () => {
  const longRun = await prepareAndPersistVisitTurn({
    count: 100,
    questionCount: 5,
    paddingLength: 3_000,
  });
  try {
    expect(longRun.raw.length).toBeGreaterThan(256 * 1024);
    expect(longRun.bookmark).toBeTruthy();
    expect(longRun.preview?.questions).toHaveLength(5);
  } finally {
    longRun.close();
  }
});

test.each([8, 24])(
  'reopens existing unversioned long %i-result >256K UTF-16 row byte-identically with bookmark preview',
  async legacyCount => {
    const dir = mkdtempSync(join(tmpdir(), 'orot-visit-legacy-'));
    const dbPath = join(dir, 'records.sqlite');
    const connection = openSqliteTestDatabase(dbPath);
    const signal = new AbortController().signal;
    try {
      await prepareBorrowedDatabase(connection.database);
      const seeded = await seedPriorAiResultsForVisit(
        connection.database,
        legacyCount,
        6_500,
      );
      const registry = new LocalEvidenceReferenceRegistry();
      const { background, registerSource } =
        await readPriorAiResultsInPagesOfEight({
          database: connection.database,
          storage: seeded.storage,
          data: seeded.data,
          registry,
          expectedCount: legacyCount,
        });
      const target = await prepareConversationVisitTarget({
        data: seeded.data,
        registry,
        appointmentId: appointment.id,
        signal,
      });
      const captured = await captureConversationVisitCandidates({
        target: target!,
        candidates: buildVisitQuestionCandidates(
          seeded.citationItems,
          background,
          5,
        ),
        validate: async () => true,
        register: registerSource,
        registry,
        signal,
      });
      const legacyJson = JSON.stringify({
        id: VISIT_TURN_ID,
        sessionId: VISIT_SESSION_ID,
        createdAt: VISIT_CREATED_AT,
        providerId: 'synthetic-provider',
        modelId: 'synthetic-model',
        status: 'complete',
        question: '진료 질문을 준비해 주세요',
        answer: '진료 질문을 준비했어요.',
        sources: captured.sources,
        citations: [],
        visitQuestions: {
          appointmentId: appointment.id,
          source: captured.source,
          candidates: captured.candidates,
        },
      });
      expect(legacyJson.length).toBeGreaterThan(256 * 1024);
      await seeded.storage.startRequest({
        id: VISIT_TURN_ID,
        sessionId: VISIT_SESSION_ID,
        sessionVersion: 0,
        question: '진료 질문을 준비해 주세요',
        createdAt: VISIT_CREATED_AT,
      });
      await connection.database.execute(
        'INSERT INTO conversation_artifacts (id, session_id, created_at, result_json) VALUES (?, ?, ?, ?)',
        [VISIT_TURN_ID, VISIT_SESSION_ID, VISIT_CREATED_AT, legacyJson],
      );
      await connection.database.execute(
        "UPDATE conversation_requests SET status = 'completed' WHERE id = ?",
        [VISIT_TURN_ID],
      );
      await connection.database.execute(
        'INSERT INTO conversation_completions (request_id, session_id, message_id) VALUES (?, ?, ?)',
        [VISIT_TURN_ID, VISIT_SESSION_ID, VISIT_TURN_ID],
      );

      const [presentation] = await seeded.storage.readSessionPresentationMany(
        VISIT_SESSION_ID,
        0,
        [VISIT_TURN_ID],
      );
      const bookmark =
        presentation && 'archivedVisitBookmark' in presentation
          ? presentation.archivedVisitBookmark
          : undefined;
      expect(bookmark).toBeTruthy();
      const marker = bindArchivedVisitBookmark(bookmark!, 0);
      expect(
        archivedVisitBookmarkOriginal(marker, {
          id: VISIT_SESSION_ID,
          version: 0,
        }),
      ).toBeTruthy();
      const refs = createSavedVisitQuestionReferences(
        connection.database,
        async () => {},
        () => true,
      );
      const preview = await refs.readArchivedVisitBookmarkPreview({
        marker,
        lease: { id: VISIT_SESSION_ID, version: 0 },
        current: () => true,
      });
      expect(preview?.questions).toHaveLength(5);

      const afterRow = String(
        (
          await connection.database.execute(
            'SELECT result_json FROM conversation_artifacts WHERE id = ?',
            [VISIT_TURN_ID],
          )
        ).rows[0]?.result_json,
      );
      expect(afterRow).toBe(legacyJson);
    } finally {
      connection.close();
      rmSync(dir, { recursive: true, force: true });
    }
  },
);
