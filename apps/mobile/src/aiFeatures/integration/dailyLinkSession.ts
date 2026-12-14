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
import type { askDailyLink } from './dailyLinkConsent';
import type { DailyRead } from './dailyReportReadPolicy';

const descriptions = {
  [r.memory]: 'Check a reviewed memory linked to this exact record.',
  [r.generated]:
    'Check a saved AI summary linked to this record or its approved memory.',
  [r.conversation]:
    'Check a saved answer linked to this record or its approved memory.',
  [r.research]:
    'Check a saved research result linked to this record. No online search.',
  [r.personalSource]:
    'Verify the original record disclosed by a matched result.',
  [r.memorySource]: 'Verify the reviewed memory disclosed by a matched result.',
} as const;
const MAX_LINK_PROMPTS = Object.keys(descriptions).length;
export type DailyLinkAccess = {
  database: SqlDatabase;
  ask: typeof askDailyLink;
  consulted?: boolean;
};

// One generation, one request per domain. Declining or failing a prompt stops
// further link prompts in the same report to avoid modal fatigue. Durable
// report citations remain original facts; no parent ID, alias, prose, or
// permission is serializable.
export function dailyLinkSession(
  access: DailyLinkAccess,
  day: DailyReportCalendarWindow,
  snapshot: DailyReportSnapshotResult,
  groups: readonly (readonly number[])[],
  reads: Map<number, DailyRead>,
) {
  const anchors = new Map(
    [...reads].flatMap(([index, read]) => {
      const members = groups[index];
      if (read.span || members?.length !== 1) return [];
      const row = snapshot.lineage[members[0]!];
      return row && row.kind !== 'transcript_segment'
        ? [[index, row] as const]
        : [];
    }),
  );
  const used = new Set<DailyLinkName>();
  const proofs: (() => Promise<boolean>)[] = [];
  let memory: { index: number; row: LinkedRow } | undefined;
  const parents = new Map<
    DailyLinkName,
    { index: number; name: Parent; row: LinkedRow }
  >();
  let closed = false;
  let declined = false;
  let prompted = 0;
  const eligible = (name: DailyLinkName) => {
    if (closed || declined || used.has(name)) return [];
    if (name === r.personalSource || name === r.memorySource) {
      const parent = parents.get(name);
      return parent ? [parent.index] : [];
    }
    return [...anchors.keys()];
  };
  const definitions = () =>
    Object.keys(descriptions).flatMap(key => {
      const name = key as DailyLinkName;
      const indexes = eligible(name);
      return indexes.length
        ? [
            {
              name,
              description:
                descriptions[name] +
                ' Only today, after separate permission. Returns a link, not independent clinical evidence. Cite the original index only: ' +
                indexes.join(', ') +
                '.',
              inputSchema: {
                type: 'object',
                required: ['index'],
                properties: { index: { type: 'integer' } },
                additionalProperties: false,
              },
            } as const,
          ]
        : [];
    });
  const recheck = async () => {
    if (closed) return false;
    for (const proof of proofs) if (!(await proof()) || closed) return false;
    return true;
  };
  return {
    definitions,
    recheck,
    // True only after an approved lookup began, so skipping or prompt failure
    // does not strip model analysis when zero linked records were consulted.
    consulted: () => access.consulted === true,
    close() {
      closed = true;
      proofs.length = 0;
      parents.clear();
      memory = undefined;
    },
    async lookup(
      raw: string,
      index: number,
      signal: AbortSignal,
      owns: () => boolean,
      refresh: () => Promise<boolean>,
    ): Promise<{ index: number; text: string } | undefined> {
      const name = raw as DailyLinkName;
      const anchor = anchors.get(index);
      const current = () => !closed && !signal.aborted && owns();
      if (
        !anchor ||
        !current() ||
        !Object.prototype.hasOwnProperty.call(descriptions, name) ||
        !eligible(name).includes(index)
      )
        return;
      used.add(name);
      prompted += 1;
      const denied = {
        index,
        text: 'Unavailable. Do not infer absence or cite this lookup.',
      };
      try {
        const allowed = await access.ask(name, signal, {
          current: prompted,
          max: MAX_LINK_PROMPTS,
        });
        if (!current()) return;
        if (!allowed) {
          declined = true;
          return denied;
        }
        access.consulted = true;
        if (!(await refresh()) || !current()) return;
        if (!(await recheck()) || !current()) return;
        const prior = parents.get(name);
        const source = memory?.index === index ? memory.row : undefined;
        const linked = source
          ? {
              kind: 'reviewed_memory' as const,
              localId: source.id,
              revision: source.revision,
            }
          : undefined;
        const read = (
          domain: Parent | typeof r.memory,
          target: Parameters<typeof readDailyLink>[3],
        ) => readDailyLink(access.database, domain, day, target, current);
        if (name === r.personalSource || name === r.memorySource) {
          if (!prior || prior.index !== index) return;
          // The caller has already refreshed the original clinical row. A memory
          // drill-down also needs the separate active memory and its exact parent.
          const target = name === r.personalSource ? anchor : linked;
          if (!target || !current()) return;
          const check = async () =>
            (await read(prior.name, target))?.stamp === prior.row.stamp &&
            (name !== r.memorySource ||
              (await read(r.memory, anchor))?.stamp === source?.stamp);
          if (!(await check()) || !current()) return;
          proofs.push(check);
          return {
            index,
            text: JSON.stringify({
              source: name,
              parent: prior.name,
              verified: true,
              originalIndex: index,
            }),
          };
        }
        let target: Parameters<typeof readDailyLink>[3] = anchor;
        let row = await read(name, target);
        if (
          !row &&
          linked &&
          name !== r.memory &&
          name !== r.research &&
          current()
        ) {
          target = linked;
          row = await read(name, target);
        }
        if (!current()) return;
        if (!row) return denied;
        const expected = row.stamp;
        proofs.push(async () => (await read(name, target))?.stamp === expected);
        if (name === r.memory) memory = { index, row };
        else if (name !== r.research)
          parents.set(target === anchor ? r.personalSource : r.memorySource, {
            index,
            name,
            row,
          });
        return {
          index,
          text: JSON.stringify({
            source: name,
            linkedAt: row.createdAt,
            originalIndex: index,
            via: target === anchor ? 'original' : 'reviewed_memory',
          }),
        };
      } catch {
        if (!access.consulted) declined = true;
        return current() ? denied : undefined;
      }
    },
  };
}
