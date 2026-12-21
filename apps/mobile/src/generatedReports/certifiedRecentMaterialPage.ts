import { compareBinary } from './recentMaterialOrdering';
import { traceRecentReadAttempt } from '../providers/recentReadAttempt';
import { reportRecentSourceFailure } from '../providers/recentSourceFailureDiagnostic';
import { localQueryTimestampKey, type SqlDatabase } from '@orot/storage';
import type { CatalogCursor, RecentMaterialRow } from './catalog';
import {
  openAttestedMemoryProbe,
  type AgentProbeCursor,
} from './attestedRecentMemoryProjection';
import { recentMaterialTimestamp } from './recentMaterialTimestamp';
import { bindCatalogRowOwner } from './catalogRowOwner';
import { bindRecentAgentMemoryTap } from './recentMemoryTap';
import { bindRecentSummaryTap } from './recentSummaryTap';
import { createOwnedRecentPageContinuation } from '../storage/ownedRecentPageContinuation';
import { observeStoredRecordsRead } from '../storage/storedRecordsSeenDate';

type Position = { readonly key: string; readonly clock: string };
type Row = { readonly key: string; readonly createdAt: string };
type Probe<RowType extends Row> = {
  // Every physical index entry examined is represented, including denied entries.
  readonly entries: readonly {
    readonly position: Position;
    readonly admitted?: RowType;
  }[];
  readonly exhausted: boolean;
};
type State<R extends Row> = {
  readonly resume?: Position;
  readonly held: readonly R[];
};
type Result<R extends Row> =
  | { readonly kind: 'incomplete'; readonly state: State<R> }
  | { readonly kind: 'complete'; readonly rows: readonly R[] };

function comparePosition(left: Position, right: Position): number {
  if (left.clock !== right.clock) return left.clock > right.clock ? -1 : 1;
  return compareBinary(right.key, left.key);
}
/**
 * Certify only a full visible material prefix or an actually exhausted merge.
 * A raw, even denied slot proves that every unseen attested row is older.
 * The caller must retain incomplete state privately under the same owning DB
 * revision and reprove that revision when publishing, including staged refresh.
 */
function certifyMaterialProbe<R extends Row>(
  ordinary: readonly R[],
  state: State<R>,
  probe: Probe<R>,
  positionOf: (row: R) => Position,
  pageSize: number,
): Result<R> {
  if (!Number.isSafeInteger(pageSize) || pageSize < 1)
    throw new Error('Invalid material page size.');
  if (!probe.exhausted && !probe.entries.length)
    throw new Error('An open metadata probe must advance its cursor.');
  let resume = state.resume;
  const held = [...state.held];
  for (const { position, admitted } of probe.entries) {
    if (resume && comparePosition(resume, position) >= 0)
      throw new Error('The protected metadata cursor did not advance.');
    if (admitted && comparePosition(position, positionOf(admitted)) !== 0)
      throw new Error('The admitted row does not match its index position.');
    resume = position;
    if (admitted && held.length < pageSize) held.push(admitted);
  }
  const rows = [...ordinary, ...held]
    .sort((left, right) => comparePosition(positionOf(left), positionOf(right)))
    .slice(0, pageSize);
  // The ordinary stream already produced its own first page under the same
  // revision: when full, its omitted tail cannot enter the merged first page.
  const tail = rows.at(-1);
  if (
    probe.exhausted ||
    (rows.length === pageSize &&
      resume &&
      tail &&
      comparePosition(positionOf(tail), resume) <= 0)
  )
    return { kind: 'complete', rows };
  return { kind: 'incomplete', state: { resume, held } };
}

/** Offered only by the app's exact guarded owner after legacy readiness. */
export interface RecentMaterialReadyLease {
  readonly database: SqlDatabase;
  readonly isCurrent: () => boolean;
}

const recentMaterialContinuations =
  createOwnedRecentPageContinuation<RecentMaterialRow>(
    () => new Error('Recent material continuation is unavailable.'),
  );

export const recentMaterialCursorForPageRow =
  recentMaterialContinuations.cursorForPageRow;

export function requireRecentMaterialCursorScope(
  before: CatalogCursor | undefined,
  scope: object,
) {
  recentMaterialContinuations.requireOwnedCursor(before, scope);
}

export async function readProtectedRecentMaterialPage(
  lease: RecentMaterialReadyLease,
  before: CatalogCursor | undefined,
  options: {
    readonly signal: AbortSignal;
    readonly isCurrent: () => boolean;
    readonly canRetry?: () => Promise<boolean>;
  },
  scope: object = lease,
) {
  const continuation = recentMaterialContinuations.requireOwnedCursor(
    before,
    scope,
  );
  const current = () =>
    !options.signal.aborted &&
    options.isCurrent() &&
    lease.isCurrent() &&
    (!continuation ||
      (continuation.database === lease.database && continuation.current()));
  const enter = () => {
    try {
      return openAttestedMemoryProbe(lease.database, current, options.signal);
    } catch (error) {
      reportRecentSourceFailure(
        'recent_records_agent_witness',
        error,
        options.signal,
      );
      throw error;
    }
  };
  // The probe asks no writer-settlement admission: a concurrent writer can
  // neither refuse nor delay this page. Only a lost owner refuses entry.
  const probe = enter();
  const noteRead = observeStoredRecordsRead();
  const witness = { ...probe.witness, dispose: probe.close };
  const width = 20;
  type Step =
    | { kind: 'pending'; witness: typeof witness; advance: () => Promise<Step> }
    | {
        kind: 'complete';
        witness: typeof witness;
        rows: readonly RecentMaterialRow[];
        more: boolean;
      };
  let state: State<RecentMaterialRow> = { held: [] };
  let cursor: AgentProbeCursor | undefined;
  const positionOf = (row: RecentMaterialRow): Position => ({
    clock: localQueryTimestampKey(recentMaterialTimestamp(row.createdAt)),
    key: row.key,
  });
  try {
    traceRecentReadAttempt(options.signal, 'agent_catalog', 'started');
    const ordinary = await probe.ordinary(before, width + 1).catch(error => {
      reportRecentSourceFailure(
        'recent_records_agent_catalog',
        error,
        options.signal,
      );
      throw error;
    });
    traceRecentReadAttempt(
      options.signal,
      'agent_catalog',
      options.signal?.aborted ? 'cancelled' : 'completed',
    );
    const advance = async (): Promise<Step> => {
      const slice = await probe.read(before, cursor);
      let result: Result<RecentMaterialRow>;
      try {
        result = certifyMaterialProbe(
          ordinary,
          state,
          slice,
          positionOf,
          width + 1,
        );
      } catch (error) {
        reportRecentSourceFailure(
          'recent_records_agent_certify',
          error,
          options.signal,
        );
        throw error;
      }
      if (result.kind === 'complete') {
        const more = result.rows.length > width;
        const rows = result.rows.slice(0, width);
        // A report opened from these rows stays bound to this database.
        witness.requireCurrent();
        for (const row of rows) {
          recentMaterialContinuations.bind(row, {
            database: lease.database,
            scope,
            current: lease.isCurrent,
          });
          bindCatalogRowOwner(row, lease.isCurrent);
          bindRecentSummaryTap(row, lease);
          bindRecentAgentMemoryTap(row, lease);
        }
        noteRead(rows.length > 0);
        return {
          kind: 'complete',
          witness,
          rows,
          more,
        };
      }
      state = result.state;
      cursor = slice.entries.at(-1)?.cursor;
      return { kind: 'pending', witness, advance };
    };
    return await advance();
  } catch (error) {
    witness.dispose();
    throw error;
  }
}
