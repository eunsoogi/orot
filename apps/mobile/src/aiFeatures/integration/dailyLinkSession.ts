import type { JsonObject, JsonValue } from '@orot/model-runtime';
import type { SqlDatabase, SqlExecutor } from '@orot/storage';
import { appDataReads as r } from '../../conversationTools/appDataReads';
import type { DailyReportCalendarWindow } from '../../healthEvidence/healthContext/dailyReportWindow';
import type { DailyReportSnapshotResult } from '../../healthEvidence/healthContext/dailyReportSnapshotResult';
import {
  readDailyLink,
  type DailyLinkName,
  type LinkedRow,
  type Parent,
} from './dailyLinkedSource';
import {
  DAILY_NO_MATCH_REASON,
  dailyOutOfWindowResult,
  queryMentionsOutOfWindowDate,
  type DailyRead,
} from './dailyReportReadPolicy';

const LINK_DOMAINS: ReadonlySet<DailyLinkName> = new Set([
  r.memory,
  r.generated,
  r.conversation,
  r.research,
  r.personalSource,
  r.memorySource,
]);

export type DailyLinkAccess = {
  database: SqlDatabase;
};

type DisclosedSource = {
  readonly domain: typeof r.personalSource | typeof r.memorySource;
  readonly index: number;
  readonly parent: Parent;
  readonly row: LinkedRow;
};

/** The same reviewed-memory identity is used for discovery and drill-down. */
function memoryAnchor(source?: LinkedRow) {
  return (
    source && {
      kind: 'reviewed_memory' as const,
      localId: source.id,
      revision: source.revision,
    }
  );
}

/**
 * Same-day linked-record session for `local-reviewed-memory`, saved artifacts,
 * and their `artifact-*-source` drill-downs. Uses shared query / evidenceId
 * inputs rather than Daily-only `{ index }` arguments. One request per domain
 * per generation, returning only link presence, timestamp, and path metadata.
 */
export function dailyLinkSession(
  access: DailyLinkAccess,
  day: DailyReportCalendarWindow,
  snapshot: DailyReportSnapshotResult,
  groups: readonly (readonly number[])[],
  reads: Map<number, DailyRead>,
  ordinals?: ReadonlyMap<number, number>,
  sessionCurrent: () => boolean = () => true,
) {
  const anchors = new Map(
    [...reads].flatMap(([index, read]) => {
      const members = groups[index];
      if (read.span || members?.length !== 1) return [];
      const row = snapshot.lineage[members[0]!];
      const ordinal = ordinals ? ordinals.get(index) : index;
      return row && row.kind !== 'transcript_segment' && ordinal !== undefined
        ? [[ordinal, row] as const]
        : [];
    }),
  );
  const db = access.database;
  const used = new Set<DailyLinkName>();
  const proofs: ((tx?: SqlExecutor) => Promise<boolean>)[] = [];
  const memories = new Map<number, LinkedRow>();
  const disclosed = new Map<string, DisclosedSource>();
  let sequence = 0;
  let closed = false;

  const isEligible = (name: DailyLinkName) => !closed && !used.has(name);

  const recheck = async (tx?: SqlExecutor) => {
    if (closed) return false;
    for (const proof of proofs) if (!(await proof(tx)) || closed) return false;
    return true;
  };

  return {
    isLinkTool: (name: string): name is DailyLinkName =>
      LINK_DOMAINS.has(name as DailyLinkName),
    isEligible,
    recheck,
    close() {
      closed = true;
      proofs.length = 0;
      disclosed.clear();
      memories.clear();
    },
    async lookup(
      raw: string,
      args: JsonObject,
      signal: AbortSignal,
      owns: () => boolean,
      refresh: () => Promise<boolean>,
    ): Promise<JsonValue | undefined> {
      const name = raw as DailyLinkName;
      const current = () => !closed && !signal.aborted && owns();
      if (!current() || !LINK_DOMAINS.has(name)) return;
      if (!isEligible(name))
        return { items: [], reason: DAILY_NO_MATCH_REASON };

      if (name !== r.personalSource && name !== r.memorySource) {
        const query = String(args.query ?? '');
        if (queryMentionsOutOfWindowDate(day, query))
          return dailyOutOfWindowResult(day);
      }

      const empty = { items: [], reason: DAILY_NO_MATCH_REASON } as const;
      if (name === r.personalSource || name === r.memorySource) {
        const evidenceId = String(args.evidenceId ?? '');
        const prior = disclosed.get(evidenceId);
        if (!prior || prior.domain !== name) return empty;
      } else if (!anchors.size) {
        return empty;
      }

      used.add(name);
      try {
        if (!(await refresh()) || !current()) return;
        if (!(await recheck()) || !current()) return;

        const read = (
          domain: Parent | typeof r.memory,
          target: Parameters<typeof readDailyLink>[3],
          ...options: [refuse?: () => undefined, transaction?: SqlExecutor]
        ) => readDailyLink(db, domain, day, target, current, ...options);
        // Saved proofs outlive an individual per-call AbortSignal and must check
        // the live report session rather than a completed tool call's signal.
        const proofCurrent = () => !closed && sessionCurrent();
        const readProof = (
          domain: Parent | typeof r.memory,
          target: Parameters<typeof readDailyLink>[3],
          transaction?: SqlExecutor,
        ) =>
          readDailyLink(
            db,
            domain,
            day,
            target,
            proofCurrent,
            undefined,
            transaction,
          );

        if (name === r.personalSource || name === r.memorySource) {
          const evidenceId = String(args.evidenceId ?? '');
          const prior = disclosed.get(evidenceId);
          if (!prior || prior.domain !== name) return empty;
          const anchor = anchors.get(prior.index);
          const source = memories.get(prior.index);
          const linked = memoryAnchor(source);
          const target = name === r.personalSource ? anchor : linked;
          if (!target || !current()) return;
          const check = async (tx?: SqlExecutor) =>
            (await readProof(prior.parent, target, tx))?.stamp ===
              prior.row.stamp &&
            (name !== r.memorySource ||
              (anchor !== undefined &&
                (await readProof(r.memory, anchor, tx))?.stamp ===
                  source?.stamp));
          if (!(await check()) || !current()) return;
          proofs.push(check);
          return {
            items: [
              { evidenceId, index: prior.index, verifiedParent: prior.parent },
            ],
          };
        }

        const pending: {
          index: number;
          row: LinkedRow;
          target: Parameters<typeof readDailyLink>[3];
          direct: boolean;
        }[] = [];
        for (const [index, anchor] of anchors) {
          if (!current()) return;
          const source = memories.get(index);
          const linked = memoryAnchor(source);
          // Refusal stops this anchor, while absence permits the established memory path.
          let refused = false;
          const refuse = () => {
            refused = true;
            return undefined;
          };
          let target: Parameters<typeof readDailyLink>[3] = anchor;
          let row = await read(name, target, refuse);
          if (
            !row &&
            !refused &&
            linked &&
            name !== r.memory &&
            name !== r.research &&
            current()
          ) {
            target = linked;
            row = await read(name, target, refuse);
          }
          if (!current()) return;
          if (!row) continue;
          pending.push({ index, row, target, direct: target === anchor });
        }
        if (!current()) return;
        // Only a completed lookup may publish its source identifiers and proofs.
        const items: JsonValue[] = [];
        for (const { index, row, target, direct } of pending) {
          const expected = row.stamp;
          proofs.push(
            async tx => (await readProof(name, target, tx))?.stamp === expected,
          );
          const via = direct ? 'o' : 'm';
          if (name === r.memory) memories.set(index, row);
          if (name === r.memory || name === r.research) {
            items.push({ index, linkedAt: row.createdAt, via });
          } else {
            const evidenceId = `e${++sequence}`;
            disclosed.set(evidenceId, {
              domain: direct ? r.personalSource : r.memorySource,
              index,
              parent: name,
              row,
            });
            items.push({ evidenceId, index, linkedAt: row.createdAt, via });
          }
        }
        return items.length ? { items } : empty;
      } catch {
        return current() ? empty : undefined;
      }
    },
  };
}
