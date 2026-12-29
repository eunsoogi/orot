import '../../../test-support/mocks/conversationExecution';
import {
  noteCarriedReport,
  publishCarriedSummary,
  readCarriedSummary,
} from '../carriedSummaryStore';
import {
  sessionFixture,
  withPromptCheckpointFile,
} from '../testSupport/promptCheckpointSessions';

const { readFileSync } = require('node:fs') as {
  readFileSync(path: string): { includes(text: string): boolean };
};
const createdAt = '2026-12-24T00:00:00.000Z';

/** Below one page, across several pages, and the most that one body can hold.
 * A shorter summary after a longer one must not leave the end of the longer. */
test.each([
  [40, 40],
  [6000, 6000],
  [6000, 40],
  [40, 6000],
])(
  'no text of a removed or replaced summary stays in the database file (%i, then %i characters)',
  (...lengths) =>
    withPromptCheckpointFile(async path => {
      const f = await sessionFixture(path);
      const db = f.fixture.database;
      try {
        // SQLite's own defaults, as the app opens the database.
        for (const [pragma, value] of [
          ['journal_mode', 'delete'],
          ['secure_delete', 0],
        ] as const)
          expect((await db.execute(`PRAGMA ${pragma}`)).rows[0]).toEqual({
            [pragma]: value,
          });
        await f.append('turn-1', 1);
        const publish = async (word: string, length: number) => {
          const previous = await readCarriedSummary(db);
          const claims = Array.from(
            { length: Math.ceil(length / 25) },
            (_, n) => `${word} 가상문장 ${n}번이에요.`,
          );
          expect(
            await publishCarriedSummary(db, {
              ...(previous ? { previousToken: previous.token } : {}),
              claims,
              sources: [
                {
                  kind: 'turn',
                  id: 'turn-1',
                  revision: '',
                  sessionId: f.session.id,
                },
              ],
              settled: [],
              createdAt,
            }),
          ).toBe(true);
        };
        const found = (word: string) => readFileSync(path).includes(word);
        await noteCarriedReport(
          db,
          { kind: 'daily', id: 'waiting', revision: '' },
          createdAt,
        );
        await publish('Zaubernuss', lengths[0]!);
        expect(found('Zaubernuss')).toBe(true);
        await publish('Quittenbaum', lengths[1]!);
        expect([found('Zaubernuss'), found('Quittenbaum')]).toEqual([
          false,
          true,
        ]);
        await db.execute(
          "DELETE FROM conversation_artifacts WHERE id='turn-1'",
        );
        expect(found('Quittenbaum')).toBe(false);
        expect(await readCarriedSummary(db)).toBeUndefined();
        // A report that still waits is not part of the removed summary.
        expect(
          (await db.execute('SELECT kind, id FROM carried_summary_sources'))
            .rows,
        ).toEqual([{ kind: 'daily', id: 'waiting' }]);
      } finally {
        f.fixture.close();
      }
    }),
);
