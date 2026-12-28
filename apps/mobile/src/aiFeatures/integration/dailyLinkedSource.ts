import { isAgentMemoryProvenance } from '@orot/agent-memory';
import {
  createManualHistoryRepository,
  localQueryTimestampKey,
  localQueryTimestampKeyExpression,
  type SqlDatabase,
  type SqlExecutor,
} from '@orot/storage';
import { compareTimestamps, TimestampSchema } from '@orot/domain';
import { appDataReads as r } from '../../conversationTools/appDataReads';
import type { DailyReportCalendarWindow } from '../../healthEvidence/healthContext/dailyReportWindow';
import { providerVisiblePersistedMemory } from '../../memory/providerVisibleMemory';
import { decodeAgentMemoryRecord } from '../../storage/agentMemoryStorageRecords';
import { unusableAgentMemoryIds } from '../../storage/savedMemorySourceState';
import { assertRetainedRecordsCurrent } from '../../storage/retainedRecordFreshness';
import { readCurrentRetainedSummary } from '../../storage/summaryArtifactRevalidation';
import { decodeSavedSymptomSummary } from '../../storage/symptomSummaryStorageCodec';
import { decodeConversationArtifact } from '../../storage/conversationArtifactCodec';
import { assertConversationArtifactCurrent } from '../../storage/conversationArtifactFreshness';
import { createReadOnlyPeriodValidation } from '../../storage/readOnlyPeriodValidation';
import { readCurrentResearch } from '../../storage/researchArtifactInputs';
import { decodeResearchArtifact } from '../../storage/researchArtifactCodec';
import { RetainedSourceInvalidError } from './retainedSourceError';
import type { DailyReportLineage } from '../../storage/dailyReportStorageTypes';
import { fingerprint, stableJson } from './evidenceUtils';

export type Parent =
  typeof r.generated | typeof r.conversation | typeof r.research;
export type DailyLinkName =
  Parent | typeof r.memory | typeof r.personalSource | typeof r.memorySource;
export type LinkedRow = {
  id: string;
  revision: string;
  createdAt: string;
  stamp: string;
};
type Anchor = Pick<DailyReportLineage, 'kind' | 'localId' | 'revision'>;
function today(at: string, day: DailyReportCalendarWindow) {
  return (
    day.dataWindow &&
    TimestampSchema.safeParse(at).success &&
    compareTimestamps(at, day.interval.fromInclusive) >= 0 &&
    compareTimestamps(at, day.effectiveCutoff) < 0
  );
}

// Select only reviewed, typed, single-source memories. Never use the normal
// engine load here: it may perform maintenance on unrelated stored memories.
async function memory(
  tx: SqlExecutor,
  db: SqlDatabase,
  day: DailyReportCalendarWindow,
  a: Anchor,
  refuse?: () => undefined,
) {
  const { rows } = await tx.execute(
    `SELECT id,record_json FROM agent_memory_records
 WHERE json_extract(record_json,'$.createdAt')>=? AND json_extract(record_json,'$.createdAt')<?
 AND json_extract(record_json,'$.meta.provenance.sourceReferences[0].kind')=?
 AND json_extract(record_json,'$.meta.provenance.sourceReferences[0].id')=?
 AND NOT EXISTS(SELECT 1 FROM agent_memory_removed_sources WHERE source_id=?)
 ORDER BY json_extract(record_json,'$.createdAt') DESC,id LIMIT 1`,
    [
      Date.parse(day.interval.fromInclusive),
      Date.parse(day.effectiveCutoff),
      a.kind,
      a.localId,
      a.localId,
    ],
  );
  const row = rows[0];
  if (!row) return;
  let value: ReturnType<typeof decodeAgentMemoryRecord>;
  try {
    value = decodeAgentMemoryRecord(row.record_json);
  } catch (error) {
    // Only the selected row's pure decoder may become an initial no-link.
    if (!refuse) throw error;
    return refuse();
  }
  const p = value.meta.provenance;
  if (
    value.id !== row.id ||
    !Number.isSafeInteger(value.createdAt) ||
    !value.text.trim() ||
    !providerVisiblePersistedMemory(value) ||
    !isAgentMemoryProvenance(p) ||
    p.reviewState === 'user_stated' ||
    p.sourceIds.length !== 1 ||
    p.sourceIds[0] !== a.localId ||
    p.sourceReferences?.length !== 1 ||
    p.sourceReferences[0]?.kind !== a.kind ||
    p.sourceReferences[0].id !== a.localId ||
    p.sourceDates?.length ||
    (await unusableAgentMemoryIds(tx)).has(value.id)
  )
    return refuse?.();
  const createdAt = new Date(value.createdAt).toISOString();
  if (!today(createdAt, day)) return refuse?.();
  const revision = fingerprint({ text: value.text, meta: value.meta });
  await assertRetainedRecordsCurrent(
    tx,
    [{ kind: 'reviewed_memory', id: value.id, revision }],
    createManualHistoryRepository(db),
  );
  return {
    id: value.id,
    createdAt,
    revision,
    stamp: stableJson([value.id, revision, createdAt]),
  };
}

// Filter on the original typed row and exact revision before decoding any
// saved result. Nested artifacts, unbounded periods and sibling inputs cannot
// become new Daily evidence through this lookup.
async function parent(
  tx: SqlExecutor,
  db: SqlDatabase,
  day: DailyReportCalendarWindow,
  a: Anchor,
  name: Parent,
  refuse?: () => undefined,
) {
  const research = name === r.research;
  const conversation = name === r.conversation;
  const table = research
    ? 'research_artifacts'
    : conversation
      ? 'conversation_artifacts'
      : 'symptom_summary_runs';
  const json = research ? 's.snapshot_json' : 's.result_json';
  const path = research ? '$.inputSources' : '$.sources';
  const at = research
    ? "json_extract(s.snapshot_json,'$.createdAt')"
    : 's.created_at';
  const clock = localQueryTimestampKeyExpression(at);
  const visible = conversation
    ? `AND EXISTS(SELECT 1 FROM conversation_artifact_sessions ss JOIN conversation_artifact_generation g ON g.singleton=1 AND g.generation=ss.generation WHERE ss.id=s.session_id AND ss.hidden=0)
 AND NOT EXISTS(SELECT 1 FROM conversation_deleted_artifacts d WHERE d.id=s.id)`
    : research
      ? ''
      : 'AND NOT EXISTS(SELECT 1 FROM daily_report_revisions d WHERE d.run_id=s.id)';
  const { rows } = await tx.execute(
    `SELECT s.id,${json} AS payload,${at} AS instant${conversation ? ',s.session_id' : ''} FROM ${table} s
 WHERE ${clock}>=? AND ${clock}<? ${visible}
 AND json_array_length(${json},'${path}')=1 AND json_array_length(${json},'${path}[0].records')=1
 AND json_extract(${json},'${path}[0].reference.sourceKind')=?
 AND json_extract(${json},'${path}[0].records[0].kind')=?
 AND json_extract(${json},'${path}[0].records[0].id')=?
 AND json_extract(${json},'${path}[0].records[0].revision')=?
 ORDER BY ${clock} DESC,s.id LIMIT 1`,
    [
      localQueryTimestampKey(day.interval.fromInclusive),
      localQueryTimestampKey(day.effectiveCutoff),
      a.kind === 'reviewed_memory' ? 'reviewed_memory' : 'personal_record',
      a.kind,
      a.localId,
      a.revision,
    ],
  );
  const row = rows[0];
  if (!row) return;
  if (typeof row.instant !== 'string' || !today(row.instant, day))
    return refuse?.();
  const period = createReadOnlyPeriodValidation(tx);
  if (research) {
    const value = decodeResearchArtifact(row.id, row.payload);
    if (
      !value ||
      value.createdAt !== row.instant ||
      !(await readCurrentResearch(tx, db, 'research-' + value.id))
    )
      return refuse?.();
  } else if (conversation) {
    const value = decodeConversationArtifact(row.payload);
    if (
      !value ||
      value.id !== row.id ||
      value.sessionId !== row.session_id ||
      value.createdAt !== row.instant ||
      value.status !== 'complete' ||
      value.dailyReport ||
      value.healthSummary ||
      value.visitQuestions
    )
      return refuse?.();
    await assertConversationArtifactCurrent(tx, db, value, false, period);
  } else {
    const value = decodeSavedSymptomSummary(row.payload);
    if (
      !value ||
      value.id !== row.id ||
      value.createdAt !== row.instant ||
      !(await readCurrentRetainedSummary(
        tx,
        { id: value.id, revision: fingerprint(value) },
        createManualHistoryRepository(db),
        period,
      ))
    )
      return refuse?.();
  }
  const revision = fingerprint(row.payload);
  return {
    id: String(row.id),
    createdAt: row.instant,
    revision,
    stamp: stableJson([name, row.id, revision, row.instant, a]),
  };
}

export async function readDailyLink(
  db: SqlDatabase,
  name: Parent | typeof r.memory,
  day: DailyReportCalendarWindow,
  a: Anchor,
  current: () => boolean,
  // Initial discovery distinguishes a refused candidate from an absent row.
  // Returned-link rechecks omit this callback and keep their strict behavior.
  refuse?: () => undefined,
  transaction?: SqlExecutor,
) {
  let result: LinkedRow | undefined;
  if (!current()) return;
  const read = async (raw: SqlExecutor) => {
    // Reuse authoritative validators, but deny any lazy schema or quarantine
    // write before it can run on the report connection.
    const tx: SqlExecutor = {
      execute(sql, args) {
        if (!current() || !/^\s*SELECT\s/i.test(sql))
          throw new Error('Daily read unavailable.');
        return raw.execute(sql, args);
      },
    };
    try {
      result = await (name === r.memory
        ? memory(tx, db, day, a, refuse)
        : parent(tx, db, day, a, name, refuse));
    } catch (error) {
      if (!refuse || !(error instanceof RetainedSourceInvalidError))
        throw error;
      refuse();
    }
  };
  await (transaction ? read(transaction) : db.transaction(read));
  return current() ? result : undefined;
}
