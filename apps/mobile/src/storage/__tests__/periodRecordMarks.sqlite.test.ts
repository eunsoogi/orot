import '../../../test-support/mocks/deviceKeychain';
import { readClosedToModelUse } from '../closedToModelUse';
import { setupConversationArtifactSchema } from '../conversationArtifactSchema';
import { setupResearchInputs } from '../researchArtifactInputs';
import { createResearchArtifactStorage } from '../researchArtifactStorage';
import {
  changesThatKeepAnswers,
  citedOverPeriod,
  deleteRecord,
  editRecord,
} from '../testSupport/closingReasonsThroughReports';
import { setup } from '../testSupport/conversationHistoryDisplayFixture';

type F = Awaited<ReturnType<typeof setup>>;
const marks = async (f: F) =>
  (
    await f.db.execute(
      'SELECT report_kind, report_id, closed FROM saved_period_record_marks ORDER BY report_kind',
    )
  ).rows;
const closed = async (f: F) =>
  (await readClosedToModelUse(f.db, ['answer'])).has('answer');
async function answerOver(
  cited: keyof typeof citedOverPeriod,
  sourceId?: string,
) {
  const f = await setup(undefined, sourceId);
  const source = await citedOverPeriod[cited](f);
  await f.save('answer', { sources: [source], citations: [source.reference] });
  return f;
}

test('a later start of the app changes no schema', async () => {
  const f = await answerOver('research');
  try {
    const schema = async () => [
      await f.db.execute('PRAGMA schema_version'),
      await f.db.execute(
        "SELECT name, sql FROM sqlite_master WHERE name GLOB '*period_record*'",
      ),
    ];
    const before = await schema();
    expect(before[1]!.rows.length).toBeGreaterThan(30);
    await f.db.transaction(async tx => {
      await setupConversationArtifactSchema(tx);
      await setupResearchInputs(tx);
    });
    expect(await schema()).toEqual(before);
  } finally {
    f.close();
  }
});

/** An answer from before this table has no saved time. What it used cannot be
 * told apart from what was added later, so both close it. */
test.each(['period', 'summary', 'research'] as const)(
  'an answer of an earlier build, through: %s',
  async cited => {
    const earlier = async () => {
      const f = await answerOver(cited);
      await f.db.execute('DELETE FROM saved_period_record_marks');
      return f;
    };
    for (const [change, expected] of [
      [changesThatKeepAnswers['a record is added'], false],
      [changesThatKeepAnswers['the same record is synced again'], false],
      [changesThatKeepAnswers['an added record is deleted'], true],
      [editRecord, true],
    ] as const) {
      const f = await earlier();
      try {
        await change(f);
        expect(await closed(f)).toBe(expected);
      } finally {
        f.close();
      }
    }
  },
);

/** The new import time is later than the save, so only the note of the
 * rewrite still tells that the record can have been used. */
test.each([
  ['edited', editRecord],
  ['deleted', deleteRecord],
] as const)(
  'a record that is imported again with the same values and then %s',
  async (_, change) => {
    for (const cited of ['period', 'summary', 'research'] as const) {
      const f = await answerOver(cited);
      try {
        await changesThatKeepAnswers['the same record is imported again'](f);
        expect(await closed(f)).toBe(false);
        await change(f);
        expect(await closed(f)).toBe(true);
      } finally {
        f.close();
      }
    }
  },
);

test.each(['period', 'summary', 'research'] as const)(
  'the source of a used record is deleted, through: %s',
  async cited => {
    const f = await answerOver(cited, 'recording');
    const remove = (id: string) =>
      f.db.execute(
        'INSERT INTO source_deletion_tombstones (source_id) VALUES (?)',
        [id],
      );
    try {
      await remove('another-recording');
      expect(await closed(f)).toBe(false);
      await remove('recording');
      // The mark comes before the record is removed, and without it.
      expect(
        await f.repository.get('health_observation', f.inside.id),
      ).toBeTruthy();
      expect(await closed(f)).toBe(true);
    } finally {
      f.close();
    }
  },
);

test('a mark leaves with its result', async () => {
  const f = await answerOver('research');
  try {
    await editRecord(f);
    expect(await marks(f)).toEqual([
      { report_kind: 'generated_research', report_id: 'research-1', closed: 1 },
    ]);
    await createResearchArtifactStorage(f.db).remove(1);
    expect(await marks(f)).toEqual([]);
  } finally {
    f.close();
  }
});
