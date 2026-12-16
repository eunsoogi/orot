import type {
  JsonValue,
  LanguageModelRequest,
  LanguageModelResponse,
} from '@orot/model-runtime';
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
