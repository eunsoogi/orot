import type {
  JsonValue,
  LanguageModelRequest,
  LanguageModelResponse,
} from '@orot/model-runtime';
import type { ReportModelFact } from './dailyReportModelAnalysis';
import { appDataReads } from '../../conversationTools/appDataReads';
import type { DailyReportSnapshotResult } from '../../healthEvidence/healthContext/dailyReportSnapshotResult';
import type { DailyReportCalendarWindow } from '../../healthEvidence/healthContext/dailyReportWindow';
import {
  dailyReadAt,
  requestedIndex,
  type DailyRead,
} from './dailyReportReadPolicy';

/** Advertise only canonical indexes in the exact selected snapshot. */
export function collectDailyReadOffers(
  snapshot: DailyReportSnapshotResult,
  groups: readonly (readonly number[])[],
  day: DailyReportCalendarWindow,
) {
  const admitted = new Map<number, DailyRead>();
  const available = new Map<DailyRead['name'], number[]>();
  groups.forEach((_, index) => {
    const read = dailyReadAt(snapshot, groups, day, index);
    if (!read) return;
    admitted.set(index, read);
    const indexes = available.get(read.name) ?? [];
    indexes.push(index);
    available.set(read.name, indexes);
  });
  return { admitted, available };
}

/** Denials contain no source values, identities, or new permissions. */
export const deniedDailyReadIndex = {
  status: 'not_executed',
  reason: 'index_not_offered_for_tool',
} as const;

export function appendDailyReadResult(
  messages: LanguageModelRequest['messages'],
  call: LanguageModelResponse['toolCalls'][number],
  result: JsonValue,
): LanguageModelRequest['messages'] {
  return [
    ...messages,
    { role: 'assistant', content: '', toolCalls: [call] },
    { role: 'tool', toolCallId: call.id, result },
  ];
}

/** Bind the provider's one exact callback without interpreting or widening its arguments. */
export function exactDailyReadCall(
  calls: LanguageModelResponse['toolCalls'],
  tools: readonly { name: string }[],
  seen: ReadonlySet<string>,
) {
  const call = calls[0];
  const index = requestedIndex(call?.arguments);
  if (
    calls.length !== 1 ||
    typeof call?.id !== 'string' ||
    !call.id.trim() ||
    seen.has(call.id) ||
    index === undefined ||
    !tools.some(tool => tool.name === call.name)
  )
    return;
  return { id: call.id, name: call.name, arguments: { index } };
}

/** Same admitted snapshot for ordinary reads, additional document reads and the
 * native predispatch fence. A removed duplicate supplies no new permissions. */
export function dailySnapshotReadSession(
  snapshot: DailyReportSnapshotResult,
  groups: readonly (readonly number[])[],
  day: DailyReportCalendarWindow,
  completeProjectedIndexes: readonly number[],
) {
  const { admitted, available } = collectDailyReadOffers(snapshot, groups, day);
  const used: DailyRead[] = [];
  const projected = new Set(completeProjectedIndexes);
  const present: DailyRead[] = [];
  for (const [name, indexes] of available) {
    if (name !== appDataReads.health && name !== appDataReads.personal)
      continue;
    const remaining = indexes.filter(index => {
      const members = groups[index]!;
      const symptom =
        members.length === 1 &&
        snapshot.values[members[0]!]!.kind === 'symptom_entry';
      if (!projected.has(index) || (name === appDataReads.personal && !symptom))
        return true;
      present.push(admitted.get(index)!);
      return false;
    });
    if (remaining.length) available.set(name, remaining);
    else available.delete(name);
  }
  return {
    admitted,
    available,
    used,
    matches(fresh: DailyReportSnapshotResult) {
      return [...used, ...present].every(initial => {
        const row = dailyReadAt(fresh, groups, day, initial.index);
        return (
          row?.name === initial.name &&
          row.stamp === initial.stamp &&
          row.span?.text === initial.span?.text
        );
      });
    },
  };
}

/** Only an exact quote admits its deferred page. The linked parent remains
 * metadata as a standalone cell; publication can still attach it as lineage. */
export function dailyDeferredSpanReceipt(
  admitted: ReadonlyMap<number, DailyRead>,
) {
  const deferred = new Set<number>();
  const metadataParents = new Set<number>();
  for (const { span } of admitted.values()) {
    if (!span) continue;
    deferred.add(span.index);
    if (span.parentMetadata) metadataParents.add(span.parentMetadata.index);
  }
  const quoted = new Set<number>();
  let deniedIndex: number | undefined;
  return {
    deny(index: number) {
      if (deferred.has(index) && !quoted.has(index)) deniedIndex = index;
    },
    quote(index: number, facts: readonly ReportModelFact[]) {
      const fact = facts[index];
      if (
        !deferred.has(index) ||
        fact?.role !== 'evidence' ||
        fact.unavailableAsEvidence
      )
        return;
      quoted.add(index);
      if (deniedIndex === index) deniedIndex = undefined;
    },
    forPublication(
      facts: readonly ReportModelFact[],
    ): readonly ReportModelFact[] {
      if (
        !metadataParents.size &&
        deniedIndex === undefined &&
        quoted.size === deferred.size
      )
        return facts;
      return facts.map((fact, index) =>
        index === deniedIndex
          ? { ...fact, unavailableAsEvidence: true }
          : metadataParents.has(index) ||
              (deferred.has(index) && !quoted.has(index))
            ? { ...fact, undeliveredDocumentEvidence: true }
            : fact,
      );
    },
  };
}
