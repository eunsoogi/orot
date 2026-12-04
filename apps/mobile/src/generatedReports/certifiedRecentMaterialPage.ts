import { traceRecentReadAttempt } from '../providers/recentReadAttempt';
import { reportRecentSourceFailure } from '../providers/recentSourceFailureDiagnostic';
import { localQueryTimestampKey, type SqlDatabase } from '@orot/storage';
import type { CatalogCursor, RecentMaterialRow } from './catalog';
import {
  openAttestedMemoryProbe,
  type AgentProbeCursor,
} from './attestedRecentMemoryProjection';
import { recentMaterialTimestamp } from './recentMaterialTimestamp';
import { settleRecentPublication } from '../storage/settledRecentPublication';
import { BoundReadWitnessUnavailable } from '../storage/boundReadResultWitness';
import { awaitIndependentReadSettlementResult } from '../storage/protectedReadEpoch';
import {
  recentInitialReadBudgetMs,
  RecentWriterStillSettling,
} from '../storage/recentReadWriterSettlement';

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

function compareBinary(left: string, right: string): number {
  if (left === right) return 0;
  const other = right[Symbol.iterator]();
  for (const unit of left) {
    const next = other.next();
    if (next.done) return 1;
    const difference = unit.codePointAt(0)! - next.value.codePointAt(0)!;
    if (difference) return difference;
  }
  return -1;
}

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

export async function readProtectedRecentMaterialPage(
  lease: RecentMaterialReadyLease,
  before: CatalogCursor | undefined,
  options: {
    readonly signal: AbortSignal;
    readonly isCurrent: () => boolean;
    readonly canRetry?: () => Promise<boolean>;
    readonly settledOwner?: () => boolean;
    readonly paintOwner?: RecentMaterialReadyLease;
  },
) {
  const current = () =>
    !options.signal.aborted && options.isCurrent() && lease.isCurrent();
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
  const deadline = performance.now() + recentInitialReadBudgetMs;
  let probe: ReturnType<typeof enter>;
  // The native protection round trip can admit another same-owner writer
  // between settlement and reacquisition. Keep the first-page budget, not a stale witness.
  for (let retries = 0; ; retries++) {
    try {
      probe = enter();
      break;
    } catch (error) {
      // Never retry a catalog/SQLite error or move a protected pagination cursor.
      const remaining = deadline - performance.now();
      if (
        before ||
        !(error instanceof BoundReadWitnessUnavailable) ||
        !options.canRetry ||
        !current() ||
        retries >= 4 ||
        remaining <= 0
      )
        throw error;
      const settlement = await awaitIndependentReadSettlementResult(
        lease.database,
        remaining,
        options.signal,
      );
      if (settlement === 'wait_expired' && options.settledOwner && current())
        throw new RecentWriterStillSettling(lease.database, current);
      if (
        settlement !== 'settled' ||
        !current() ||
        !(await options.canRetry()) ||
        !current() ||
        performance.now() >= deadline
      )
        throw error;
    }
  }
  const witness = { ...probe.witness, dispose: probe.close };
  const width = 20;
  type Step =
    | { kind: 'pending'; witness: typeof witness; advance: () => Promise<Step> }
    | {
        kind: 'complete';
        witness: typeof witness;
        rows: readonly RecentMaterialRow[];
        more: boolean;
        settle?: () => ReturnType<typeof settleRecentPublication>;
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
        const settledOwner = options.settledOwner;
        return {
          kind: 'complete',
          witness,
          rows,
          more,
          ...(settledOwner && {
            settle: () =>
              settleRecentPublication(
                lease.database,
                probe.requestWitness,
                'material',
                rows,
                more,
                // The guarded request still must be current to fork the stamp.
                // Only its paint lifetime can be independent of that request.
                options.paintOwner?.database === lease.database
                  ? options.paintOwner.isCurrent
                  : () => lease.isCurrent() && settledOwner(),
              ),
          }),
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
