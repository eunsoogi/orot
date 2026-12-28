import '../../../test-support/mocks/deviceKeychain';
import type { SqlDatabase } from '@orot/storage';
import { calendarFixture } from '../../aiFeatures/integration/testSupport/dailyReportCalendarTestFixture';
import { window } from '../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';
import { publicEvidenceFixture } from '../../aiFeatures/integration/testSupport/publicWebEvidenceTestSupport';
import { savedVisitQuestionFixture } from '../../memory/testSupport/savedVisitQuestionFixture';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import { guardedNativeDatabase } from '../../storage/protectedReadEpoch';
import { seedCalendarDailyReport } from '../../storage/testSupport/calendarDailyReportSeed';
import { setup } from '../../storage/testSupport/conversationHistoryDisplayFixture';
import { generatedMaterialSelection } from '../generatedMaterialSelection';
import {
  materialArchiveData,
  materialArchiveGeneration,
  materialConversationService,
} from '../testSupport/expectMaterialArchive';
import { displayedVisitQuestionsBookmarkTarget } from '../visitQuestionsBookmarkTarget';

let mockCalendar: ReturnType<typeof calendarFixture>;
jest.mock('../../calendar/calendarBridge', () => ({
  createCalendarBridge: () => mockCalendar.bridge,
}));
jest.mock('../conversationRecordingPickerPage', () => ({
  currentRecordingProtection: async () => true,
}));

const current = () => true;
const lease = { id: 'selected', version: 0 };
type Fixture = Awaited<ReturnType<typeof setup>>;
type Closed = 'nothing' | 'far' | 'near';

/** Two earlier answers, `far` and `near`, that the app saved one after the
 * other. The summary under one of them was then closed as an earlier build
 * closed it: with no receipt. Returns the parent link of the report. */
async function earlierAnswers(f: Pick<Fixture, 'db' | 'save'>, closed: Closed) {
  const parent = (id: string) => ({
    historicalDialogueParents: [{ id, createdAt: '2026-10-05T00:00:00.000Z' }],
  });
  await f.save('far', { answer: 'FAR' });
  await f.save('near', { answer: 'NEAR', ...parent('far') });
  return {
    link: parent('near'),
    async close() {
      if (closed === 'nothing') return;
      await f.db.execute(
        "INSERT INTO conversation_invalid_summaries (id) VALUES ('closed-summary')",
      );
      await f.db.execute(
        "INSERT INTO conversation_artifact_sources (artifact_id, record_kind, record_id) VALUES (?, 'generated_summary', 'closed-summary')",
        [closed],
      );
    },
  };
}

/** One bookmarked report of each attachable kind over those answers. */
const reports: Record<
  string,
  (
    closed: Closed,
  ) => Promise<{ database: SqlDatabase; id: string; close(): void }>
> = {
  async daily(closed) {
    const f = await setup();
    mockCalendar = calendarFixture();
    await seedCalendarDailyReport(f.db);
    const answers = await earlierAnswers(f, closed);
    // The fixture stores this report without a parent, so link it here.
    await f.db.execute(
      "INSERT INTO conversation_artifact_sources (artifact_id, record_kind, record_id) VALUES ('calendar-turn', 'generated_conversation', 'near')",
    );
    await answers.close();
    return { database: f.db, id: 'calendar-turn', close: f.close };
  },
  async health_summary(closed) {
    const f = await setup();
    const { id, providerId, modelId } = f.saved;
    await f.summaryStorage.append(f.saved);
    const answers = await earlierAnswers(f, closed);
    await f.save('summary-turn', {
      providerId,
      modelId,
      healthSummary: { summaryId: id, window },
      ...answers.link,
    });
    expect(
      await f.storage.bookmarkHealthSummary({
        artifactId: 'summary-turn',
        lease,
        current,
      }),
    ).toBe(true);
    await answers.close();
    return { database: f.db, id: 'summary-turn', close: f.close };
  },
  async visit_questions(closed) {
    const f = await savedVisitQuestionFixture();
    const answers = await earlierAnswers(f, closed);
    const { id } = await f.save('visit-turn', {
      sources: f.value.sources as never,
      visitQuestions: f.value.visitQuestions,
      ...answers.link,
    });
    expect(
      await f.storage.bookmarkVisitQuestions({
        artifactId: id,
        displayed: displayedVisitQuestionsBookmarkTarget({
          ...f.message,
          retainedTurnId: id,
        })!,
        lease,
        current,
      }),
    ).toBe(true);
    await answers.close();
    return { database: f.db, id, close: f.close };
  },
};

/** Attach the bookmark to a question as the composer does and send it. Returns
 * every request that the synthetic model received. */
async function ask(database: SqlDatabase, kind: string) {
  const catalog = await generatedMaterialSelection(
    guardedNativeDatabase(database),
    current,
  );
  const row = catalog?.rows.find(entry => entry.kind === kind);
  const picked = row && (await catalog!.pick(row));
  const generate = materialArchiveGeneration();
  if (picked) {
    const { data } = materialArchiveData(database);
    const storage = await data.openConversationArtifactStorage!();
    const fake = publicEvidenceFixture();
    const { signal } = fake.controller;
    const question = '선택한 이전 결과를 보여 주세요.';
    const request = { id: 'ask-turn', createdAt: '2090-01-01T00:00:00.000Z' };
    await storage.createSession('ask', await storage.currentGeneration());
    await storage.startRequest({
      ...request,
      sessionId: 'ask',
      sessionVersion: 0,
      question,
    });
    const send = materialConversationService({ fake, data, generate });
    await send(question, [], signal, {
      inputOrigin: 'composer',
      retentionSession: { id: 'ask', version: 0 },
      retentionRequestId: request.id,
      retentionRequestCreatedAt: request.createdAt,
      selectedMaterial: {
        ...picked,
        signal,
        isCurrent: () => !signal.aborted,
        confirm: async () => true,
      },
      onRetentionCandidate: async candidate => {
        await storage.append({
          ...candidate,
          ...request,
          sessionId: 'ask',
          status: 'complete',
        });
      },
    });
  }
  return generate.mock.calls.map(([sent]) => JSON.stringify(sent.messages));
}

/** Words of the saved report that a request with it has to contain. */
async function savedWords(database: SqlDatabase, kind: string, id: string) {
  const storage = createConversationArtifactStorage(database);
  const shown =
    kind === 'daily'
      ? (await storage.readSavedGeneratedReportReference(id, current))?.report
          .observations[0]?.text
      : kind === 'health_summary'
        ? (await storage.readSavedHealthSummaryReference(id, current))?.analysis
            .hypotheses[0]?.summary
        : (await storage.readSavedVisitQuestionReference(id, current))?.[0]
            ?.questionText;
  return shown;
}

describe.each(Object.keys(reports))('a bookmarked %s report', kind => {
  test('reaches the model when it is attached and nothing under it is closed', async () => {
    const { database, id, close } = await reports[kind]!('nothing');
    try {
      const words = await savedWords(database, kind, id);
      expect(words).toBeTruthy();
      const sent = await ask(database, kind);
      expect(sent).toHaveLength(2);
      expect(sent[1]).toContain(words);
    } finally {
      close();
    }
  });

  // Neither is a source or a direct parent of the report itself.
  test.each([
    ['its direct parent', 'near'],
    ['a distant answer', 'far'],
  ] as const)(
    'still opens, but cannot be attached, when an earlier build closed a source of %s',
    async (_name, closed) => {
      const { database, id, close } = await reports[kind]!(closed);
      try {
        expect(await savedWords(database, kind, id)).toBeTruthy();
        expect(await ask(database, kind)).toEqual([]);
      } finally {
        close();
      }
    },
  );
});
