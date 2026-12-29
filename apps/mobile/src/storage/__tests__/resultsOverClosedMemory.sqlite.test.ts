import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/localAndMemoryStorage';
import { fingerprint } from '../../aiFeatures/integration/evidenceUtils';
import { withReviewOverResults } from '../../agent/visitQuestions/testSupport/reviewOverResults';
import { readClosedToModelUse } from '../closedToModelUse';
import { unusableAgentMemoryIds } from '../savedMemorySourceState';
import {
  insertMemory,
  listedMemories,
  memoryOver,
} from '../testSupport/memoriesOverSources';

const at = '2026-10-01T02:00:00.000Z';

type Results = Parameters<Parameters<typeof withReviewOverResults>[0]>[1];

/** An answer over a record, with memories and results above it. */
async function chain(f: Results) {
  const { db } = f;
  const over = async (id: string, cited: string, kind: string) => {
    const memory = memoryOver(id, [{ id: cited, kind }]);
    await insertMemory(db, memory);
    const revision = fingerprint({ text: memory.text, meta: memory.meta });
    return {
      reference: {
        ...f.personal.reference,
        ...{ sourceKind: 'reviewed_memory', sourceId: id, evidenceId: id },
        ...{ sourceRevision: revision, evidenceRevision: revision },
      },
      records: [{ kind: 'reviewed_memory', id, revision }],
    };
  };
  const answer = (id: string, source: unknown) =>
    f.save(id, { sources: [source], citations: [] } as never);
  const catalog = async (id: number, memory: string) => {
    await db.execute(
      `INSERT INTO symptom_summary_runs (id, created_at, model_name, result_json) VALUES (?, ?, 'synthetic', '{"inputLineage":"complete"}')`,
      [`summary-${id}`, at],
    );
    await db.execute(
      "INSERT INTO symptom_summary_sources (summary_id, record_kind, record_id) VALUES (?, 'reviewed_memory', ?)",
      [`summary-${id}`, memory],
    );
    await db.execute(
      `INSERT INTO research_artifacts (id, snapshot_json, search_text) VALUES (?, '{"createdAt":"${at}"}', '')`,
      [id],
    );
    await db.execute(
      "INSERT INTO research_artifact_sources (artifact_id, record_kind, record_id) VALUES (?, 'reviewed_memory', ?)",
      [id, memory],
    );
  };
  const closed = async () => [
    ...(await readClosedToModelUse(db, [
      'base',
      'near',
      'far',
      'above',
      'other',
    ])),
    ...(await readClosedToModelUse(
      db,
      ['summary-202', 'summary-203'],
      'generated_summary',
    )),
    ...(await readClosedToModelUse(
      db,
      ['research-202', 'research-203'],
      'generated_research',
    )),
  ];

  await f.save('base', {
    sources: [f.personal],
    citations: [f.personal.reference],
  });
  const first = await over('first', 'base', 'generated_conversation');
  const second = await over('second', 'first', 'reviewed_memory');
  const unrelated = await over('unrelated', 'kept', 'source_record');
  await answer('near', first);
  await answer('far', second);
  await answer('other', unrelated);
  await catalog(202, 'second');
  await catalog(203, 'unrelated');

  const editRecord = () =>
    db.execute(
      "UPDATE health_observations SET payload_json = json_set(payload_json, '$.value.amount', 199) WHERE id = ?",
      [f.inside.id],
    );
  /** The mark on a memory is written only when the memories are read. */
  const marked = async () =>
    (await db.execute('SELECT memory_id FROM saved_memory_changes')).rows;
  return { db, over, answer, closed, editRecord, marked };
}

test('results over a memory over a closed answer are closed before the next read of the memories', () =>
  withReviewOverResults(async (_, f) => {
    const s = await chain(f);
    expect(await s.closed()).toEqual([]);
    await s.editRecord();
    expect(await s.closed()).toEqual([
      ...['base', 'near', 'far'],
      ...['summary-202', 'research-202'],
    ]);
    expect(await s.marked()).toEqual([]);
  }));

test('a memory over such a memory is out of use before that read, also in a circle', () =>
  withReviewOverResults(async (_, f) => {
    const s = await chain(f);
    const left = await s.over('left', 'right', 'reviewed_memory');
    await insertMemory(
      s.db,
      memoryOver('right', [
        { id: 'left', kind: 'reviewed_memory' },
        { id: 'second', kind: 'reviewed_memory' },
      ]),
    );
    await s.answer('above', left);
    expect([...(await unusableAgentMemoryIds(s.db))]).toEqual([]);
    expect(await s.closed()).toEqual([]);
    await s.editRecord();
    expect([...(await unusableAgentMemoryIds(s.db))].sort()).toEqual([
      'first',
      'left',
      'right',
      'second',
    ]);
    expect(await s.closed()).toContain('above');
    expect(await s.marked()).toEqual([]);
    // The read writes the marks, once, and ends in the circle too.
    const listed = async () =>
      (await listedMemories(s.db))
        .filter(row => row.unavailableReason)
        .map(row => row.id);
    expect((await listed()).sort()).toEqual([
      'first',
      'left',
      'right',
      'second',
    ]);
    expect(await s.marked()).toHaveLength(4);
  }));

test('the number of reads does not grow with the number of memories', () =>
  withReviewOverResults(async (_, f) => {
    const s = await chain(f);
    const execute = jest.spyOn(s.db, 'execute');
    const reads = async () => {
      execute.mockClear();
      await unusableAgentMemoryIds(s.db);
      await readClosedToModelUse(s.db, ['near', 'far']);
      return execute.mock.calls.length;
    };
    const add = async (from: number, to: number) => {
      for (let n = from; n < to; n++)
        await insertMemory(
          s.db,
          memoryOver(`more-${n}`, [
            {
              id: n % 2 ? 'base' : `more-${n - 1}`,
              kind: n % 2 ? 'generated_conversation' : 'reviewed_memory',
            },
          ]),
        );
    };
    await add(1, 5);
    const open = await reads();
    await add(5, 201);
    expect(await reads()).toBe(open);
    await s.editRecord();
    const closed = await reads();
    expect((await unusableAgentMemoryIds(s.db)).size).toBe(202);
    await add(201, 401);
    expect(await reads()).toBe(closed);
  }));
