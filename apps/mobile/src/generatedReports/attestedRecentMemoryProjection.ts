import { stampRecentLegacySummaryRows } from './recentLegacySummaryRevision';
import { stampRecentVisitRows } from './recentVisitStamp';
import { stampRecentConversationRows } from './recentConversationTapRevision';
import { reportRecentSourceFailure } from '../providers/recentSourceFailureDiagnostic';
import { localQueryTimestampKey } from '@orot/storage';
import type { SqlDatabase, SqlExecutor, SqlValue } from '@orot/storage';
import {
  readProtectedOrdinaryCatalog,
  type CatalogCursor,
  type RecentMaterialRow,
} from './catalog';
import {
  recentAgentMemoryTapCookie,
  recentAgentMemoryTapNames,
  recentAgentMemoryTapTable,
} from '../storage/recentAgentMemoryTapSchema';
import {
  rememberRecentMemoryIncarnation,
  rememberRecentManualMemoryRows,
} from './recentMemoryTap';
import { recentMaterialTimestamp } from './recentMaterialTimestamp';
import { BoundReadWitnessUnavailable } from '../storage/boundReadResultWitness';
import { readCommittedScreen } from '../storage/committedScreenRead';
import { protectedSqlRead } from '../storage/guardedMutationBoundary';
import {
  readSliceExclusions,
  supersessionId,
  supersessionIndex,
} from './recentMemorySliceExclusions';
const agentKeyPrefix = 'memory:agent:';
const sourceVersion = 1;
const exactSupersessionIndex =
  'CREATE INDEX ' +
  supersessionIndex +
  ' ON transcript_segments(' +
  supersessionId +
  ') WHERE ' +
  supersessionId +
  ' IS NOT NULL';
export type AgentProbeCursor = {
  readonly id: string;
  readonly createdAtMs: number;
};
type AgentMemoryMetadata = Extract<RecentMaterialRow, { origin: 'memory' }>;
function seekTime(cursor?: CatalogCursor) {
  if (!cursor) return;
  const date = recentMaterialTimestamp(cursor.createdAt);
  const ms = Date.parse(date);
  if (!Number.isFinite(ms)) throw new BoundReadWitnessUnavailable();
  // SQLite keys retain all source fractional digits; memory clocks are integers.
  // When the cursor is within a millisecond, every memory at its floor is older.
  const extra = (
    date.match(/\.(\d+)(?=(?:Z|[+-]\d{2}:\d{2})$)/i)?.[1] ?? ''
  ).slice(3);
  if (/[1-9]/.test(extra)) return { ms, equal: true };
  if (cursor.key.startsWith(agentKeyPrefix))
    return { ms, equal: true, id: cursor.key.slice(agentKeyPrefix.length) };
  // Prefix comparison is ASCII until the first differing byte. No other stream
  // key can be an agent key: current manual note IDs have their own namespace.
  return { ms, equal: cursor.key > agentKeyPrefix };
}
async function readAttestedIndexProbe(
  tx: SqlExecutor,
  before: CatalogCursor | undefined,
  resume: AgentProbeCursor | undefined,
  hasQuarantine: boolean,
  incarnationCookie?: number,
) {
  const probeSize = resume ? 8 : 21;
  const seek = resume
    ? { ms: resume.createdAtMs, equal: true, id: resume.id }
    : seekTime(before);
  const read = (
    predicate: string,
    parameters: readonly SqlValue[],
    limit: number,
  ) =>
    tx.execute(
      'SELECT id, recent_created_at_ms AS clock, ' +
        (incarnationCookie !== undefined
          ? `(SELECT CAST(stamp AS TEXT) FROM ${recentAgentMemoryTapTable} r WHERE r.id=agent_memory_records.id)`
          : 'NULL') +
        ' AS incarnation FROM agent_memory_records ' +
        'INDEXED BY agent_memory_recent_metadata_idx WHERE recent_metadata_version=? ' +
        predicate +
        ' ORDER BY recent_created_at_ms DESC,id COLLATE BINARY DESC LIMIT ?',
      [sourceVersion, ...parameters, limit],
    );
  const at = seek?.equal
    ? (
        await read(
          'AND recent_created_at_ms=?' +
            (seek.id === undefined ? '' : ' AND id COLLATE BINARY<?'),
          seek.id === undefined ? [seek.ms] : [seek.ms, seek.id],
          probeSize,
        )
      ).rows
    : [];
  const older =
    at.length < probeSize
      ? (
          await read(
            seek ? 'AND recent_created_at_ms<?' : '',
            seek ? [seek.ms] : [],
            probeSize - at.length,
          )
        ).rows
      : [];
  const raw = [...at, ...older];
  const candidates = raw.map(row => {
    if (
      typeof row.id !== 'string' ||
      row.id.length === 0 ||
      typeof row.clock !== 'number' ||
      !Number.isSafeInteger(row.clock) ||
      !Number.isFinite(new Date(row.clock).getTime())
    )
      throw new BoundReadWitnessUnavailable();
    return { id: row.id, clock: row.clock, incarnation: row.incarnation };
  });
  const excludedById = await readSliceExclusions(tx, candidates, hasQuarantine);
  const entries = candidates.map(row => {
    const excluded = excludedById.get(row.id);
    if (excluded === undefined) throw new BoundReadWitnessUnavailable();
    const key = agentKeyPrefix + row.id;
    const createdAt = new Date(row.clock).toISOString();
    const admitted: AgentMemoryMetadata | undefined = !excluded
      ? { key, id: row.id, createdAt, origin: 'memory' }
      : undefined;
    if (admitted)
      rememberRecentMemoryIncarnation(
        admitted,
        row.incarnation,
        incarnationCookie,
      );
    return {
      position: { key, clock: localQueryTimestampKey(createdAt) },
      cursor: { id: row.id, createdAtMs: row.clock },
      admitted,
    };
  });
  return { entries, exhausted: raw.length < probeSize };
}
/** Private seam only: do not open the feed until an actual authoritative
 * legacy attestation/readiness gate and the indexed supersession contract exist. */
export function openAttestedMemoryProbe(
  database: SqlDatabase,
  isRouteCurrent: () => boolean,
  signal: AbortSignal,
) {
  const currentOwner = () => !signal.aborted && isRouteCurrent();
  if (!currentOwner()) throw new BoundReadWitnessUnavailable();
  const requireOwner = () => {
    if (!currentOwner()) throw new BoundReadWitnessUnavailable();
  };
  /** One committed snapshot; `work` can run again when a commit interrupts it. */
  const readTransaction = (work: (tx: SqlExecutor) => Promise<void>) =>
    readCommittedScreen(database, reader =>
      reader.transaction(native =>
        work({
          async execute(sql, binds) {
            requireOwner();
            if (!protectedSqlRead(sql)) throw new BoundReadWitnessUnavailable();
            return native.execute(sql, binds);
          },
        }),
      ),
    );
  const close = () => {
    signal.removeEventListener('abort', close);
  };
  signal.addEventListener('abort', close, { once: true });
  return {
    close,
    witness: {
      // Ownership only: the route, owner and cancellation. No database
      // revision or writer epoch decides whether a page may stay visible.
      isCurrent: currentOwner,
      requireCurrent: requireOwner,
      verify: async () => currentOwner(),
    },
    async ordinary(before?: CatalogCursor, limit?: number) {
      let rows: readonly RecentMaterialRow[] = [];
      await readTransaction(async tx => {
        rows = await readProtectedOrdinaryCatalog(tx, before, signal, limit);
        await stampRecentVisitRows(tx, rows);
        await stampRecentLegacySummaryRows(tx, rows);
        await stampRecentConversationRows(tx, rows, currentOwner);
        await rememberRecentManualMemoryRows(tx, rows);
      });
      requireOwner();
      return rows;
    },
    async read(before?: CatalogCursor, resume?: AgentProbeCursor) {
      let result:
        Awaited<ReturnType<typeof readAttestedIndexProbe>> | undefined;
      let phase:
        | 'recent_records_agent_slice'
        | 'recent_records_agent_schema'
        | 'recent_records_agent_legacy' = 'recent_records_agent_slice';
      try {
        await readTransaction(async tx => {
          phase = 'recent_records_agent_schema';
          const schema = await tx.execute(
            'SELECT name,sql,type,tbl_name,schema_version AS tap_schema_cookie FROM sqlite_master CROSS JOIN pragma_schema_version WHERE name IN (?,?,?,?,?,?,?,?,?,?)',
            [
              supersessionIndex,
              'memory_parent_quarantine',
              'agent_memory_removed_sources',
              'typed_deletion_markers',
              ...recentAgentMemoryTapNames,
            ],
          );
          if (
            !schema.rows.some(
              row =>
                row.name === supersessionIndex &&
                typeof row.sql === 'string' &&
                row.sql.replace(/\s+/g, ' ') === exactSupersessionIndex,
            ) ||
            !schema.rows.some(
              row => row.name === 'agent_memory_removed_sources',
            ) ||
            !schema.rows.some(row => row.name === 'typed_deletion_markers')
          )
            throw new BoundReadWitnessUnavailable();
          phase = 'recent_records_agent_legacy';
          const stillPending = await tx.execute(
            'SELECT id FROM agent_memory_records INDEXED BY agent_memory_legacy_pending_idx WHERE recent_legacy_pending = 1 LIMIT 1',
          );
          if (stillPending.rows.length) throw new BoundReadWitnessUnavailable();
          phase = 'recent_records_agent_slice';
          result = await readAttestedIndexProbe(
            tx,
            before,
            resume,
            schema.rows.some(row => row.name === 'memory_parent_quarantine'),
            recentAgentMemoryTapCookie(schema.rows),
          );
        });
        requireOwner();
        if (!result) throw new BoundReadWitnessUnavailable();
        return result;
      } catch (error) {
        reportRecentSourceFailure(phase, error, signal);
        throw error;
      }
    },
  };
}
