import type { JsonObject, JsonValue } from '@orot/model-runtime';
import type { SqlDatabase } from '@orot/storage';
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
  const memories = new Map<number, LinkedRow>();
  const disclosed = new Map<string, DisclosedSource>();
  let sequence = 0;
  let closed = false;

  const isEligible = (name: DailyLinkName) => !closed && !used.has(name);

  return {
    isLinkTool: (name: string): name is DailyLinkName =>
      LINK_DOMAINS.has(name as DailyLinkName),
    isEligible,
    close() {
      closed = true;
      disclosed.clear();
      memories.clear();
    },
    async lookup(
      raw: string,
      args: JsonObject,
      signal: AbortSignal,
      owns: () => boolean,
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
        used.add(name);
        return {
          items: [
            { evidenceId, index: prior.index, verifiedParent: prior.parent },
          ],
        };
      }
      if (!anchors.size) return empty;

      used.add(name);
      try {
        const read = (
          domain: Parent | typeof r.memory,
          target: Parameters<typeof readDailyLink>[3],
          refuse: () => undefined,
        ) => readDailyLink(db, domain, day, target, current, refuse);
        const pending: {
          index: number;
          row: LinkedRow;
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
          pending.push({ index, row, direct: target === anchor });
        }
        if (!current()) return;
        // Only a completed lookup may publish its source identifiers.
        const items: JsonValue[] = [];
        for (const { index, row, direct } of pending) {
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
