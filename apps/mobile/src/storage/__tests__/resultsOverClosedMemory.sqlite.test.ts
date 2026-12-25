import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/localAndMemoryStorage';
import { fingerprint } from '../../aiFeatures/integration/evidenceUtils';
import { withReviewOverResults } from '../../agent/visitQuestions/testSupport/reviewOverResults';
import { readClosedToModelUse } from '../closedToModelUse';
import { unusableAgentMemoryIds } from '../savedMemorySourceState';
import { insertMemory, memoryOver } from '../testSupport/memoriesOverSources';

const at = '2026-10-01T02:00:00.000Z';

test('what rests on a closed answer through memories is closed before the next read of the memories', () =>
  withReviewOverResults(async (_, f) => {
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
      ...(await readClosedToModelUse(db, ['base', 'near', 'far', 'other'])),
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
    expect(await closed()).toEqual([]);

    await db.execute(
      "UPDATE health_observations SET payload_json = json_set(payload_json, '$.value.amount', 199) WHERE id = ?",
      [f.inside.id],
    );
    const { rows } = await db.execute('SELECT * FROM saved_memory_changes');
    expect(rows).toEqual([]);
    expect(await closed()).toEqual([
      ...['base', 'near', 'far'],
      ...['summary-202', 'research-202'],
    ]);
    const unusable = await unusableAgentMemoryIds(db);
    expect(
      ['first', 'second', 'unrelated'].filter(id => unusable.has(id)),
    ).toEqual(['first', 'second']);
  }));
