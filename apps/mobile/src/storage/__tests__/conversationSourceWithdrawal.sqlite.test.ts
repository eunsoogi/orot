import { setup } from '../testSupport/conversationHistoryDisplayFixture';
import { withdrawArchivedEvidence } from '../conversationWithdrawnEvidence';
import type { ConversationHistoryPresentation } from '../conversationArchivePresentationRow';

/** Deleting a directly cited source keeps the saved answer and withdraws
 * only the evidence that cited it; an unrelated deletion changes nothing. */
test('a deleted cited record closes reuse but keeps all original displayed citations', async () => {
  const f = await setup();
  try {
    await f.save('cited', {
      answer: 'Synthetic cited answer',
      sources: [f.personal, f.external],
      citations: [f.personal.reference, f.external.reference],
    });
    const before = (await f.display(['cited']))[0] as Extract<
      ConversationHistoryPresentation,
      { status: 'complete' | 'partial' }
    >;
    expect(before.savedCitations).toHaveLength(2);
    expect(before.savedCitationSourceCount).toBe(2);

    // An unrelated record's deletion changes nothing.
    const unrelated = { ...f.inside, id: 'synthetic-unrelated-observation' };
    await f.repository.put('health_observation', unrelated);
    await f.repository.delete('health_observation', unrelated.id);
    expect((await f.display(['cited']))[0]).toEqual(before);
    expect(
      (await f.storage.readManyWithAncestry(['cited'])).items,
    ).toHaveLength(1);

    const dialogue = () =>
      f.storage.readProtectedPromptHistory(
        'selected',
        0,
        [],
        new AbortController().signal,
      );
    expect((await dialogue())?.map(turn => turn.id)).toEqual(['cited']);
    // The first step of a deletion sets this mark, and the second one can still
    // fail. It records no withdrawal on its own, but the answer already shows
    // what it shows after the deletion.
    await f.db.execute(
      'INSERT INTO agent_memory_removed_sources (source_id) VALUES (?)',
      [f.inside.id],
    );
    const stopped = (await f.display(['cited']))[0];
    const recorded = await f.db.execute(
      'SELECT 1 FROM conversation_artifact_withdrawn_sources',
    );
    expect(recorded.rows).toEqual([]);
    expect(await dialogue()).toEqual([]);

    await f.repository.delete('health_observation', f.inside.id);
    // The kept answer may repeat the deleted record: it is never sent back
    // to a model as prior dialogue.
    expect(await dialogue()).toEqual([]);
    const after = (await f.display(['cited']))[0] as typeof before;
    expect(stopped).toEqual(after);
    // The answer and original citation ordinals stay as saved; only the
    // evidence count is withdrawn.
    expect(after).toMatchObject({
      id: 'cited',
      answer: 'Synthetic cited answer',
      savedCitationSourceCount: 0,
    });
    expect(after.savedCitations).toEqual(before.savedCitations);
    // Tools, bookmarks and new answers still reject it as not current.
    const strict = await f.storage
      .readManyWithAncestry(['cited'])
      .then(result => result.items.filter(Boolean))
      .catch(() => []);
    expect(strict).toHaveLength(0);
    const withdrawn = await f.db.execute(
      'SELECT record_kind, record_id FROM conversation_artifact_withdrawn_sources WHERE artifact_id = ?',
      ['cited'],
    );
    expect(withdrawn.rows).toContainEqual({
      record_kind: 'health_observation',
      record_id: f.inside.id,
    });
  } finally {
    f.close();
  }
}, 60000);

test('a Daily Summary section loses only its own count when its record is withdrawn', async () => {
  const row = {
    id: 'daily',
    sessionId: 'selected',
    createdAt: '2026-10-05T00:00:00.000Z',
    question: 'q',
    status: 'complete',
    answer: 'a',
    dailyReportSections: [
      { title: 'A', evidenceCount: 2, sourceRecordIds: ['a', 'b'] },
      { title: 'B', evidenceCount: 1, sourceRecordIds: ['c'] },
      { title: 'C', list: true },
      { title: 'D', evidenceCount: 3 },
    ],
  } as unknown as ConversationHistoryPresentation;
  const rows = new Map([['daily', row]]);
  const tx = {
    execute: jest.fn(async (query: string) =>
      query.includes('conversation_artifact_withdrawn_sources')
        ? {
            rows: [
              {
                artifact_id: 'daily',
                record_kind: 'health_observation',
                record_id: 'b',
              },
            ],
          }
        : { rows: [{ id: 'daily', result_json: '{}' }] },
    ),
  };
  await withdrawArchivedEvidence(tx as never, rows);
  expect(
    (rows.get('daily') as { dailyReportSections: unknown }).dailyReportSections,
  ).toEqual([
    { title: 'A' },
    { title: 'B', evidenceCount: 1, sourceRecordIds: ['c'] },
    { title: 'C', list: true },
    // A section that kept no record IDs cannot prove it is unrelated.
    { title: 'D' },
  ]);
  // No withdrawal: no further read and no change.
  const untouched = new Map([['daily', row]]);
  const empty = { execute: jest.fn(async () => ({ rows: [] })) };
  await withdrawArchivedEvidence(empty as never, untouched);
  expect(empty.execute).toHaveBeenCalledTimes(1);
  expect(untouched.get('daily')).toBe(row);
});
