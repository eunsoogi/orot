import type { PersistedMemoryRecord } from '@orot/agent-memory';
import type { VisitQuestionCreate } from '@orot/domain';
import type { SqlExecutor } from '@orot/storage';
import { visitQuestionMemorySnapshot } from '../agent/visitQuestions/visitQuestionMemorySnapshot';
import { unusableAgentMemoryIds } from './savedMemorySourceState';
import { directMemoryParentsAvailable } from './agentMemoryDirectParents';
import { listInvalidatedMemorySources } from './agentMemoryInvalidatedSources';
import {
  memoryParentAvailable,
  memoryParentQuarantineSources,
  quarantineMemory,
  setupMemoryParentQuarantine,
} from './agentMemoryParentQuarantine';
import {
  memoryPeriodIds,
  renewMemoryPeriodAttestation,
} from './agentMemoryPeriodAttestation';
import { decodeAgentMemoryRecord } from './agentMemoryStorageRecords';
import { deletedSymptomIds } from './agentMemorySymptomQuarantine';
import {
  citedMemoryPeriods,
  inheritedVisitMemoryPeriodsAvailable,
} from './citedMemoryPeriods';
import { readClosedToModelUse } from './closedToModelUse';
import { legacyVisitPeriodAvailable } from './legacyVisitPeriodQuarantine';
import { listQuestionsOnDeletedRecord } from './restsOnDeletedRecord';
import { questionSourcesOutOfUse } from './sourcesOutOfUse';
import { restsOnEditedSource } from './visitGeneratedSourcePolicy';

export const visitReviewMemoryKey = (appointmentId: string) =>
  `visit-question-review:${appointmentId}`;

/** Of these IDs, the ones that a deletion names. A deletion also names the
 * questions that belonged to the deleted source, although their rows stay. */
async function removedAmong(tx: SqlExecutor, ids: readonly string[]) {
  const { rows: tables } = await tx.execute(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('agent_memory_removed_sources', 'source_deletion_tombstones')",
  );
  if (!tables.length) return [];
  const { rows } = await tx.execute(
    `SELECT value FROM json_each(?) WHERE value IN (${tables
      .map(({ name }) => `SELECT source_id FROM ${name}`)
      .join(' UNION ')})`,
    [JSON.stringify(ids)],
  );
  return rows.map(row => String(row.value));
}

/** Whether one of these earlier AI results was deleted or hidden, or no model may
 * read it any more because what it was built on was edited or deleted. */
async function restsOnClosedResult(
  tx: SqlExecutor,
  sources: VisitQuestionCreate['generatedArtifactSources'] = [],
) {
  if (!sources.length) return false;
  if (await restsOnEditedSource(tx, sources)) return true;
  // The rule below follows links in the catalog of saved answers. Without it no
  // answer was ever stored here.
  const { rows } = await tx.execute(
    "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'conversation_artifacts'",
  );
  if (!rows.length) return false;
  for (const { kind, id } of sources)
    if ((await readClosedToModelUse(tx, [id], kind)).size) return true;
  return false;
}

/** The saved memories that this question cites. A question of an earlier build
 * names them only in the metadata of its generation. */
const citedMemories = (question: VisitQuestionCreate) => [
  ...(question.citedMemoryIds ?? []),
  ...(question.generation?.sources ?? []).flatMap(source =>
    source.sourceKind === 'reviewed_memory' ? [source.sourceId] : [],
  ),
];

/** The questions of a visit that its review memory leaves out: AI may not read
 * what belongs to a deleted source or rests on an AI result or a memory that is
 * out of use, and the memory store refuses a memory over a replaced or closed
 * reference. Left in, one such question would keep all the others out of the
 * memory, and saving again would give the same result.
 * `saved` names the questions that were stored before this save. Their sources
 * were not looked up for it, so a question without an excerpt, whose sources are
 * known by ID only, stays in while those sources are still stored. */
export async function questionsLeftOutOfMemory(
  tx: SqlExecutor,
  questions: readonly VisitQuestionCreate[],
  saved: ReadonlySet<string>,
): Promise<ReadonlySet<string>> {
  const cited = new Map(
    questions.map(question => [
      question.id,
      visitQuestionMemorySnapshot([question]).sourceIds,
    ]),
  );
  const refused = new Set([
    ...(await removedAmong(tx, [...cited.values()].flat())),
    ...(await listInvalidatedMemorySources(tx)),
    ...(await deletedSymptomIds(tx)),
    ...(await memoryParentQuarantineSources(tx)).ids,
  ]);
  const unusable = await unusableAgentMemoryIds(tx);
  const leftOut = new Set<string>();
  for (const question of questions) {
    const sourceIds = cited.get(question.id)!;
    if (
      sourceIds.some(id => refused.has(id)) ||
      citedMemories(question).some(id => unusable.has(id)) ||
      (await restsOnClosedResult(tx, question.generatedArtifactSources)) ||
      !(await directMemoryParentsAvailable(tx, {
        meta: { provenance: { sourceIds } },
      })) ||
      (saved.has(question.id) &&
        ((await questionSourcesOutOfUse(tx, [question])).length > 0 ||
          (!citedMemories(question).length &&
            !(await inheritedVisitMemoryPeriodsAvailable(tx, question))))) ||
      (await listQuestionsOnDeletedRecord(tx, [question])).size > 0
    )
      leftOut.add(question.id);
  }
  return leftOut;
}

/** Take the memories of earlier reviews of this visit out of every AI use, in the
 * transaction that saves the questions, so that a memory that cannot be written
 * afterwards never leaves the earlier text readable. Their rows stay as they are.
 * Only a memory whose whole text equals that of the questions being saved is
 * still the memory of these questions. Call this before the question rows are
 * written: they are what a memory over a health period is bound to. */
async function retireEarlierReviewMemories(
  tx: SqlExecutor,
  appointmentId: string,
  questions: readonly VisitQuestionCreate[],
) {
  const kept: PersistedMemoryRecord[] = [];
  let retired = false;
  const { text, sourceIds } = visitQuestionMemorySnapshot(questions);
  await setupMemoryParentQuarantine(tx);
  const { rows } = await tx.execute(
    `SELECT id, record_json FROM agent_memory_records
      WHERE CASE WHEN json_valid(record_json) THEN json_extract(record_json, '$.meta.memoryKey') END = ?
      ORDER BY id`,
    [visitReviewMemoryKey(appointmentId)],
  );
  const unusable = await unusableAgentMemoryIds(tx);
  const parents = await memoryParentQuarantineSources(tx);
  for (const row of rows) {
    if (unusable.has(row.id) || parents.quarantinedIds.has(String(row.id)))
      continue;
    let record: PersistedMemoryRecord;
    try {
      record = decodeAgentMemoryRecord(row.record_json);
    } catch {
      // AI reads no unreadable row, and it must not stop the person's save.
      continue;
    }
    const available = await memoryParentAvailable(tx, record, parents);
    if (available && record.text === text) {
      kept.push(record);
      continue;
    }
    // Also one that AI cannot read now: showing a hidden conversation again
    // must not bring back the text from before this save.
    await quarantineMemory(tx, record);
    retired ||= available;
  }
  return {
    /** Whether a memory that AI could read until now was taken out. */
    retired,
    /** After the questions are written: whether the one stored memory is already
     * that of the saved questions, so that none has to be written. */
    async isCurrent() {
      let current = 0;
      const closed = await unusableAgentMemoryIds(tx);
      for (const record of kept) {
        const stillStored = await tx.execute(
          'SELECT 1 FROM agent_memory_records WHERE id = ?',
          [record.id],
        );
        // A write of this save can change a source of the memory.
        if (!stillStored.rows.length || closed.has(record.id)) continue;
        if (memoryPeriodIds(record).length)
          await renewMemoryPeriodAttestation(tx, record, citedMemoryPeriods);
        const { sourceIds: stored } = record.meta.provenance as {
          sourceIds: readonly string[];
        };
        if (
          (await memoryParentAvailable(tx, record)) &&
          stored.length === sourceIds.length &&
          sourceIds.every(id => stored.includes(id))
        )
          current += 1;
      }
      return current === 1 && kept.length === 1;
    },
  };
}

/** Before the memory store was first opened, there is no memory to take back and
 * no deletion that it knows of. */
async function hasMemoryStore(tx: SqlExecutor) {
  const { rows } = await tx.execute(
    "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name IN ('agent_memory_records', 'agent_memory_removed_sources')",
  );
  return rows.length === 2;
}

/** The memory side of a save of reviewed questions, in its transaction: call this
 * before the question rows are written and `finish` after them. `finish` says
 * which questions the memory holds, and whether no memory has to be written:
 * the stored one already says this, or every question belongs to a deleted
 * source. */
export async function beginReviewMemory(
  tx: SqlExecutor | undefined,
  appointmentId: string,
  reviewed: readonly VisitQuestionCreate[],
  stored: ReadonlyMap<string, unknown>,
) {
  if (!(tx && (await hasMemoryStore(tx))))
    return {
      finish: async () => ({
        ...{ questions: reviewed, retired: false, current: false },
      }),
    };
  const leftOut = await questionsLeftOutOfMemory(
    tx,
    reviewed,
    new Set(stored.keys()),
  );
  const questions = reviewed.filter(question => !leftOut.has(question.id));
  const earlier = await retireEarlierReviewMemories(
    tx,
    appointmentId,
    questions,
  );
  return {
    async finish() {
      // A question saved by an older version has no stamp of its review. Without
      // one, a memory over its earlier AI result is refused at every save.
      for (const question of questions)
        if (question.generatedArtifactSources?.length)
          await legacyVisitPeriodAvailable(tx, question);
      const current = !questions.length || (await earlier.isCurrent());
      return { questions, retired: earlier.retired, current };
    },
  };
}
