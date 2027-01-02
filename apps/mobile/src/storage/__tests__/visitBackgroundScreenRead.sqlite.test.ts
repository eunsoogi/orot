import { createRecordRepository } from '@orot/storage';
import { appointment } from '../../agent/visitQuestions/testSupport/persistenceFixtures';
import { captureConversationVisitCandidates } from '../../aiFeatures/integration/captureConversationVisitCandidates';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { prepareConversationVisitTarget } from '../../aiFeatures/integration/conversationVisitTarget';
import { question } from '../../aiFeatures/integration/testSupport/savedVisitQuestionsTestSupport';
import {
  configureScreenReads,
  observeScreenReads,
} from '../committedScreenRead';
import { deletePreparedVisitQuestions } from '../deletePreparedVisitQuestions';
import { openScreenReadStore } from '../testSupport/screenReadsDuringHealthKitCommit';
import { installScreenReader } from '../testSupport/screenReadWorkload';
import {
  buildVisitQuestionCandidates,
  readPriorAiResultsInPagesOfEight,
  seedPriorAiResultsForVisit,
  VISIT_CREATED_AT,
  VISIT_SESSION_ID,
  VISIT_TURN_ID,
} from '../testSupport/visitBackgroundEvidenceFixture';
import { appendCapturedVisitTurn } from '../testSupport/visitBackgroundEvidenceRun';

jest.mock('../officialDatabaseClient', () => ({}));
jest.setTimeout(60_000);

beforeEach(() => {
  jest
    .spyOn(Date, 'now')
    .mockReturnValue(Date.parse('2026-10-07T04:00:00.000Z'));
});
afterEach(() => {
  configureScreenReads(undefined);
  observeScreenReads(undefined);
  jest.restoreAllMocks();
});

test('readSessionPresentationMany stays on read-only screen reader on digest miss (upgraded v1 row and after deletePreparedVisitQuestions)', async () => {
  const store = await openScreenReadStore('WAL');
  const signal = new AbortController().signal;
  const reader = installScreenReader(store);
  try {
    const seeded = await seedPriorAiResultsForVisit(store.database, 25, 0);
    const registry = new LocalEvidenceReferenceRegistry();
    const { background, registerSource } =
      await readPriorAiResultsInPagesOfEight({
        database: store.database,
        storage: seeded.storage,
        data: seeded.data,
        registry,
        expectedCount: 25,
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
        3,
      ),
      validate: async () => true,
      register: registerSource,
      registry,
      signal,
    });

    // 1) Simulate an upgraded v1 row with no digest row in conversation_visit_result_digests.
    const legacyId = 'upgraded-v1-visit-turn';
    const legacyJson = JSON.stringify({
      id: legacyId,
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
    await seeded.storage.startRequest({
      id: legacyId,
      sessionId: VISIT_SESSION_ID,
      sessionVersion: 0,
      question: '진료 질문을 준비해 주세요',
      createdAt: VISIT_CREATED_AT,
    });
    await store.database.execute(
      'INSERT INTO conversation_artifacts (id, session_id, created_at, result_json) VALUES (?, ?, ?, ?)',
      [legacyId, VISIT_SESSION_ID, VISIT_CREATED_AT, legacyJson],
    );
    await store.database.execute(
      "UPDATE conversation_requests SET status = 'completed' WHERE id = ?",
      [legacyId],
    );
    await store.database.execute(
      'INSERT INTO conversation_completions (request_id, session_id, message_id) VALUES (?, ?, ?)',
      [legacyId, VISIT_SESSION_ID, legacyId],
    );

    const servedLegacy: string[] = [];
    observeScreenReads(by => servedLegacy.push(by));
    const closedBeforeLegacy = reader.counts.closed;
    const [legacyRow] = await store.conversation.readSessionPresentationMany(
      VISIT_SESSION_ID,
      0,
      [legacyId],
    );
    expect(
      legacyRow &&
        'archivedVisitBookmark' in legacyRow &&
        legacyRow.archivedVisitBookmark,
    ).toBeTruthy();
    expect(servedLegacy).toEqual(['reader']);
    expect(reader.counts.closed - closedBeforeLegacy).toBe(0);

    // 2) Persist a v2 turn, partially delete one prepared question, then read on screen reader.
    const materialized = await appendCapturedVisitTurn({
      storage: seeded.storage,
      captured,
      createdAt: '2026-10-08T01:00:00.000Z',
    });
    const repo = createRecordRepository(store.database);
    for (const [
      index,
      candidate,
    ] of materialized.visitQuestions!.candidates.entries()) {
      await repo.put('visit_question', {
        ...question(candidate.identity!.id, appointment.id, index + 1, []),
        questionText: candidate.questionText,
      });
    }
    await store.database.transaction(async tx => {
      await deletePreparedVisitQuestions(tx, appointment.id, ['vq-bg-1']);
    });

    const servedAfterDelete: string[] = [];
    observeScreenReads(by => servedAfterDelete.push(by));
    const closedBeforeDelete = reader.counts.closed;
    const [afterDeleteRow] =
      await store.conversation.readSessionPresentationMany(
        VISIT_SESSION_ID,
        0,
        [VISIT_TURN_ID],
      );
    expect(
      afterDeleteRow &&
        'archivedVisitBookmark' in afterDeleteRow &&
        afterDeleteRow.archivedVisitBookmark,
    ).toBeTruthy();
    expect(servedAfterDelete).toEqual(['reader']);
    expect(reader.counts.closed - closedBeforeDelete).toBe(0);
  } finally {
    reader.uninstall();
    await store.f.close();
  }
});
