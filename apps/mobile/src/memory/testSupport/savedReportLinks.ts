import { fingerprint } from '../../aiFeatures/integration/evidenceUtils';
import { window } from '../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';
import { displayedVisitQuestionsBookmarkTarget } from '../../ragConversation/visitQuestionsBookmarkTarget';
import type { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import { seedCalendarDailyReport } from '../../storage/testSupport/calendarDailyReportSeed';
import { date } from '../../storage/testSupport/conversationHistoryDisplayFixture';
import type { SqlDatabase } from '@orot/storage';
import { savedMemoryWords as words } from './savedMemoryWords';
import {
  artifactId as visitListId,
  type savedVisitQuestionFixture,
} from './savedVisitQuestionFixture';

const live = () => true;
const lease = { id: 'selected', version: 0 };

/** Store one original of each kind the Memory screen can link to, and return
 * the step that saves the links with the app's own bookmark writers. */
export async function seedSavedReports(
  f: Omit<Awaited<ReturnType<typeof savedVisitQuestionFixture>>, 'storage'> & {
    storage: ReturnType<typeof createConversationArtifactStorage>;
  },
  database: SqlDatabase,
) {
  const { storage } = f;
  await seedCalendarDailyReport(database, { bookmarked: false });
  const [section] = f.saved.analysis.hypotheses;
  const summary = {
    ...f.saved,
    id: 'health-summary',
    analysis: {
      ...f.saved.analysis,
      hypotheses: [
        { ...section!, summary: words.healthSummary },
        { ...section!, summary: words.healthSummarySection },
      ],
    },
  };
  const possibilities = {
    ...f.saved,
    id: 'standalone-possibility',
    analysis: {
      hypotheses: [
        {
          ...section!,
          summary: words.possibilities,
          uncertainty: 'Synthetic uncertainty, not a diagnosis.',
        },
      ],
    },
  };
  await f.summaryStorage.append(summary);
  await f.summaryStorage.append(possibilities);
  await f.save('summary-turn', {
    providerId: summary.providerId,
    modelId: summary.modelId,
    healthSummary: { summaryId: summary.id, window },
  });
  const lines = [1, 2, 3, 4, 5].map(n => `Synthetic section ${n}.`);
  const answer = lines.join('\n');
  const ranges = lines.map((line, index) => {
    const start = index * (line.length + 1);
    return [start, start + line.length] as const;
  });
  await f.save('possibility-turn', {
    answer,
    entryIntent: 'possibilities',
    sources: [f.personal],
    citations: [f.personal.reference],
    possibilityOriginal: {
      version: 1,
      revision: fingerprint([1, answer, ranges]),
      ranges,
    },
  });
  await f.save('answer-turn', { answer: words.typedAnswer });
  await storage.startRequest({
    id: 'open-request',
    question: 'Synthetic follow-up',
    sessionId: lease.id,
    sessionVersion: lease.version,
    createdAt: date,
  });

  return async function saveLinks() {
    const owner = { lease, current: live, confirmProtected: async () => true };
    const pin = await storage.prepareAnswerMemory({
      id: 'answer-turn',
      owner: lease,
      currentRequestId: 'open-request',
      current: live,
    });
    expect([
      await storage.bookmarkDailyReport({
        artifactId: 'calendar-turn',
        lease: { id: 'follow-up-session', version: 0 },
        current: live,
      }),
      await storage.bookmarkHealthSummary({
        ...owner,
        artifactId: 'summary-turn',
      }),
      await storage.bookmarkHealthSummarySection(
        {
          ...owner,
          artifactId: 'summary-turn',
          revision: fingerprint(await f.summaryStorage.read(summary.id)),
        },
        1,
        'section-link',
      ),
      await storage.bookmarkDiseasePossibilities({
        id: possibilities.id,
        revision: fingerprint(await f.summaryStorage.read(possibilities.id)),
        current: live,
      }),
      await storage.bookmarkConversationPossibility({
        ...owner,
        artifactId: 'possibility-turn',
      }),
      await storage.bookmarkVisitQuestions({
        artifactId: visitListId,
        displayed: displayedVisitQuestionsBookmarkTarget(f.message)!,
        lease,
        current: live,
      }),
      await pin?.commit(),
      await storage.saveHeardCallAnswer({
        id: 'call-answer',
        owner: lease,
        answer: words.callAnswer,
        current: live,
      }),
    ]).toEqual([true, true, 'section-link', true, true, true, true, true]);
  };
}
