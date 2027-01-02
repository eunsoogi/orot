import { mockDevice } from './mockStoredSaveServices';
import { fingerprint } from '../../aiFeatures/integration/evidenceUtils';
import { window } from '../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';
import { calendarFixture } from '../../aiFeatures/integration/testSupport/dailyReportCalendarTestFixture';
import { settledTestConnection } from '../../assistantAppearance/testSupport/settledTestConnection';
import type { GeneratedSaveToolId } from '../../conversationTools/generatedSaveDeclarations';
import {
  savedVisitQuestionFixture,
  artifactId as visitId,
} from '../../memory/testSupport/savedVisitQuestionFixture';
import type { ConversationSessions } from '../../ragConversation/conversationSessions';
import { conversationTreatmentOwnership } from '../../ragConversation/conversationTreatmentOwnership';
import type { DisplayMessage } from '../../ragConversation/conversationDisplayMessage';
import { createConversationArtifactStorage } from '../conversationArtifactStorage';
import { setupHeardCallAnswers } from '../heardCallAnswerStore';
import { visitQuestionsLinkMemoryDeviceOwner } from '../ordinaryConversationMemoryDeviceOwner';
import { guardedNativeDatabase } from '../protectedReadEpoch';
import { seedCalendarDailyReport } from './calendarDailyReportSeed';
import { setup } from './conversationHistoryDisplayFixture';

type Fixture = Awaited<ReturnType<typeof setup>>;

/** A stored original with the exact reply the conversation shows for it. */
const originals: Record<
  Exclude<GeneratedSaveToolId, 'remember-visit-questions'>,
  (f: Fixture) => Promise<{
    id: string;
    reply: Partial<DisplayMessage>;
    sessionId?: string;
    /** The stored question, where it is not the shared one. */
    question?: string;
  }>
> = {
  async 'remember-conversation-answer'(f) {
    const { id } = await f.save('stored-answer', {
      answer: 'Stored synthetic answer',
    });
    return { id, reply: { content: 'Stored synthetic answer' } };
  },
  async 'remember-daily-report'(f) {
    const daily = await seedCalendarDailyReport(f.db, { bookmarked: false });
    return {
      id: 'calendar-turn',
      sessionId: 'follow-up-session',
      question: 'What does this report mean?',
      reply: {
        dailyReport: {
          identity: daily.identity,
          runId: 'daily-report-calendar',
          revision: 1,
        } as DisplayMessage['dailyReport'],
      },
    };
  },
  async 'remember-health-summary'(f) {
    await f.summaryStorage.append(f.saved);
    const { id } = await f.save('stored-summary', {
      providerId: f.saved.providerId,
      modelId: f.saved.modelId,
      healthSummary: { summaryId: f.saved.id, window },
    });
    return {
      id,
      reply: {
        healthSummary: {
          analysis: { savedSummary: { status: 'saved', id: f.saved.id } },
        } as unknown as DisplayMessage['healthSummary'],
      },
    };
  },
  async 'remember-possibilities-report'(f) {
    const answer = [1, 2, 3, 4, 5].map(n => `Synthetic section ${n}.`);
    let offset = 0;
    const ranges = answer.map(line => {
      const range = [offset, offset + line.length] as const;
      offset += line.length + 1;
      return range;
    });
    const text = answer.join('\n');
    const { id, createdAt } = await f.save('stored-possibility', {
      answer: text,
      entryIntent: 'possibilities',
      sources: [f.personal],
      citations: [f.personal.reference],
      possibilityOriginal: {
        version: 1,
        revision: fingerprint([1, text, ranges]),
        ranges,
      },
    });
    return {
      id,
      reply: {
        content: text,
        committedPossibilityOriginal: true,
        committedPossibilityCreatedAt: createdAt,
      },
    };
  },
};

/** The stored field that makes each original the one shown. */
const identity: Record<GeneratedSaveToolId, string> = {
  'remember-conversation-answer': '$.answer',
  'remember-daily-report': '$.dailyReport.runId',
  'remember-possibilities-report': '$.answer',
  'remember-health-summary': '$.healthSummary.summaryId',
  'remember-visit-questions': '$.visitQuestions.candidates[0].questionText',
};

/** One stored original of the kind a save tool names, in a real test
 * database, with the displayed conversation that shows it. An error of
 * `afterCommit` reaches a writer whose commit is already known. */
export async function storedSaveOriginal(
  tool: GeneratedSaveToolId,
  afterCommit?: () => void,
  beforeTransaction?: () => void,
) {
  mockDevice.calendar = calendarFixture();
  mockDevice.keychain.clear();
  const visit =
    tool === 'remember-visit-questions'
      ? await savedVisitQuestionFixture()
      : undefined;
  const f: Fixture = visit ?? (await setup());
  const stored: Awaited<
    ReturnType<(typeof originals)[keyof typeof originals]>
  > =
    tool === 'remember-visit-questions'
      ? { id: visitId, reply: visit!.message }
      : await originals[tool](f);
  const settled = settledTestConnection(f.db);
  const database = guardedNativeDatabase(
    settled,
    undefined,
    async (operation, observe) => {
      beforeTransaction?.();
      await settled.transactionWithSettlement!(operation, observe);
      afterCommit?.();
    },
  );
  // The app's startup installs this before any call.
  await database.transaction(setupHeardCallAnswers);
  const storage = createConversationArtifactStorage(
    database,
    owner => owner === database,
  );
  mockDevice.database = database;
  mockDevice.bookmarks = storage;
  if (visit) {
    // Links to visit questions need their own device permission first.
    const owner = await visitQuestionsLinkMemoryDeviceOwner.openOwner();
    expect(await owner.enable(() => true)).toBe(true);
  }
  const messages: DisplayMessage[] = [
    {
      id: 1,
      role: 'user',
      content: stored.question ?? 'Synthetic question',
    },
    {
      content: 'Synthetic reply',
      ...stored.reply,
      id: 2,
      role: 'assistant',
      retainedTurnId: stored.id,
    },
  ];
  /** Every saved link in the database, whichever tool wrote it. */
  const saved = async () =>
    [
      ...(await storage.listSavedConversationAnswers()),
      ...(await storage.listSavedGeneratedReportReferences()),
    ].map(row => row.artifactId);
  return {
    id: stored.id,
    session: { id: stored.sessionId ?? 'selected', version: 0 },
    messages,
    database,
    /** The connection under the guard; it also sees an open transaction's rows. */
    connection: f.db,
    storage,
    saved,
    /** Give the stored conversation a new version, as deleting it does. */
    expireSession: () =>
      database.execute(
        'UPDATE conversation_artifact_sessions SET version=version+1 WHERE id=?',
        [stored.sessionId ?? 'selected'],
      ),
    /** Hand the original to another stored conversation. */
    moveToAnotherSession: () =>
      database.execute(
        'UPDATE conversation_artifacts SET session_id=? WHERE id=?',
        ['foreign', stored.id],
      ),
    /** Replace the original in storage after it was shown. */
    change: () =>
      database.execute(
        'UPDATE conversation_artifacts SET result_json=json_set(result_json, ?, ?) WHERE id=?',
        [identity[tool], 'Changed after it was shown', stored.id],
      ),
    close: f.close,
  };
}

export type StoredSaveOriginal = Awaited<ReturnType<typeof storedSaveOriginal>>;

/** The open conversation that shows the original. The real store publishes a
 * new session for each change, so `show` does too. */
export function displayedOriginal(original: StoredSaveOriginal) {
  let lease: typeof original.session | undefined = original.session;
  let photoAttached = false;
  let session = {
    id: 1,
    draft: '',
    draftEditRevision: 0,
    messages: original.messages,
  };
  type Options = Parameters<typeof conversationTreatmentOwnership>;
  const getSnapshot = () => ({ activeId: 1, sessions: [session] });
  // Like the shipping retention, a first save gives a new conversation its lease.
  const retention = {
    activeLease: () => lease,
    beginSession: async () => (lease ??= original.session),
  };
  return {
    store: {
      getSnapshot,
      treatment: conversationTreatmentOwnership(
        { retention } as unknown as Options[0],
        getSnapshot as unknown as Options[1],
      ),
      photoDrafts: {
        get: () => ({ status: photoAttached ? 'ready' : 'empty' }),
      },
      savedReportLease: () => lease,
      subscribe: () => () => {},
    } as unknown as ConversationSessions,
    attachPhoto() {
      photoAttached = true;
    },
    show(messages: StoredSaveOriginal['messages']) {
      session = { ...session, messages };
    },
    setLease(next: typeof lease) {
      lease = next;
    },
  };
}
