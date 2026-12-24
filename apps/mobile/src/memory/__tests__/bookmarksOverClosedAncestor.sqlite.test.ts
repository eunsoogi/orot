import '../../../test-support/mocks/conversationExecution';
import { installConsentFingerprint } from '../../../test-support/consentFingerprint';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import {
  savedReportAccessWithdrawn,
  savedReportAccessWithdrawnBatch,
} from '../../storage/savedReportDisplayAccess';
import { guardedNativeDatabase } from '../../storage/protectedReadEpoch';
import { setupHeardCallAnswers } from '../../storage/heardCallAnswerStore';
import { seedSavedReports } from '../testSupport/savedReportLinks';
import {
  artifactId as visitListId,
  savedVisitQuestionFixture,
} from '../testSupport/savedVisitQuestionFixture';

// The fixture saves a Daily Report, which reads one empty synthetic calendar.
jest.mock('../../calendar/calendarBridge', () => ({
  createCalendarBridge: () => ({
    addEventStoreListener: () => ({ remove() {} }),
    listEventsInRange: async (fromInclusive: string, toExclusive: string) => ({
      access: 'fullAccess',
      events: [],
      query: {
        fromInclusive,
        toExclusive,
        resultLimit: null,
        complete: true,
        omittedEventCount: 0,
      },
    }),
  }),
}));

let restore: () => void;
beforeAll(() => {
  restore = installConsentFingerprint();
});
afterAll(() => restore());

const live = () => true;
const link = (from: string, to: string) =>
  [from, 'generated_conversation', to] as const;

type Storage = ReturnType<typeof createConversationArtifactStorage>;
const kinds = {
  'a Disease Possibility report': [
    'possibility-turn',
    (storage: Storage) =>
      storage.readBookmarkedConversationPossibility('possibility-turn', {
        current: live,
        confirmProtected: async () => true,
      }),
  ],
  'a health summary': [
    'summary-turn',
    (storage: Storage) =>
      storage.readSavedHealthSummaryReference('summary-turn', live),
  ],
  'Visit Questions': [
    visitListId,
    (storage: Storage) =>
      storage.readSavedVisitQuestionReference(visitListId, live),
  ],
  'a Daily Report': [
    'calendar-turn',
    (storage: Storage) =>
      storage.readSavedGeneratedReportReference('calendar-turn', live),
  ],
  'an ordinary answer': [
    'answer-turn',
    (storage: Storage) =>
      storage.readSavedConversationAnswer('answer-turn', live),
  ],
  'an answer in the conversation history': [
    'answer-turn',
    async (storage: Storage) =>
      (
        await storage.readSessionPresentationMany('selected', 0, [
          'answer-turn',
        ])
      )[0],
  ],
} as const;

describe.each(Object.keys(kinds) as (keyof typeof kinds)[])(
  '%s after an earlier build closed a result',
  kind => {
    const [id, read] = kinds[kind];

    // An earlier build left the closed row and the links behind like this.
    test.each([
      [
        'a closed answer two steps back',
        'shown',
        ['far'],
        [link('near', 'far')],
      ],
      [
        'a closed source of its direct parent',
        'shown',
        [],
        [['near', 'generated_summary', 'closed-summary']],
      ],
      ['a closed direct parent', 'refused', ['near'], []],
      [
        'a closed source of its own',
        'refused',
        [],
        [[id, 'generated_summary', 'closed-summary']],
      ],
    ] as const)('over %s is %s', async (_name, result, closed, links) => {
      const f = await savedVisitQuestionFixture();
      try {
        const database = guardedNativeDatabase(f.db);
        const storage = createConversationArtifactStorage(
          database,
          owner => owner === database,
        );
        await database.transaction(setupHeardCallAnswers);
        const saveLinks = await seedSavedReports({ ...f, storage }, database);
        await saveLinks();
        expect(await read(storage)).toBeTruthy();
        await database.execute(
          "INSERT INTO conversation_invalid_summaries (id) VALUES ('closed-summary')",
        );
        for (const parent of closed)
          await database.execute(
            'INSERT INTO conversation_invalid_parents (id) VALUES (?)',
            [parent],
          );
        for (const row of [link(id, 'near'), ...links])
          await database.execute(
            'INSERT INTO conversation_artifact_sources (artifact_id, record_kind, record_id) VALUES (?, ?, ?)',
            [...row],
          );
        if (result === 'shown') expect(await read(storage)).toBeTruthy();
        else expect(await read(storage)).toBeNull();
        // A model may use none of them: every ancestor still counts for that.
        await database.transaction(async tx => {
          expect(await savedReportAccessWithdrawn(tx, id, true)).toBe(true);
          expect([
            ...(await savedReportAccessWithdrawnBatch(tx, [id])),
          ]).toEqual([id]);
        });
      } finally {
        f.close();
      }
    });
  },
);
