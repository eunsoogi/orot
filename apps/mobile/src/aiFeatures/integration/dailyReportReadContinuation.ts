import type {
  JsonObject,
  JsonValue,
  LanguageModelRequest,
  LanguageModelResponse,
} from '@orot/model-runtime';
import type { ReportModelFact } from './dailyReportModelAnalysis';
import { appDataReads } from '../../conversationTools/appDataReads';
import type { DailyReportSnapshotResult } from '../../healthEvidence/healthContext/dailyReportSnapshotResult';
import type { DailyReportCalendarWindow } from '../../healthEvidence/healthContext/dailyReportWindow';
import { dailyReadAt, type DailyRead } from './dailyReportReadPolicy';
import { parseDailyReportToolCall } from './dailyReportToolOffer';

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

/** Validate one tool callback against the currently offered shared tools and
 * their canonical input parsers without widening or reinterpreting arguments. */
export function exactDailyReadCall(
  calls: LanguageModelResponse['toolCalls'],
  tools: readonly { name: string }[],
  seen: ReadonlySet<string>,
):
  | {
      call: LanguageModelResponse['toolCalls'][number];
      parsed: JsonObject;
    }
  | undefined {
  const call = calls[0];
  if (
    calls.length !== 1 ||
    typeof call?.id !== 'string' ||
    !call.id.trim() ||
    seen.has(call.id) ||
    !tools.some(tool => tool.name === call.name)
  )
    return;
  const parsed = parseDailyReportToolCall(call.name, call.arguments);
  if (!parsed) return;
  return { call, parsed };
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

/** Deferred excerpts retain their original ordinal; only a checked graph quote
 * can later admit the page. A linked parent remains nonclinical metadata. */
export function markDailyDeferredFacts(
  admitted: ReadonlyMap<number, DailyRead>,
  facts: readonly ReportModelFact[],
): readonly ReportModelFact[] {
  const deferred = new Set<number>();
  for (const { span } of admitted.values()) {
    if (!span) continue;
    deferred.add(span.index);
    if (span.parentMetadata) deferred.add(span.parentMetadata.index);
  }
  return facts.map((fact, index) =>
    deferred.has(index) ? { ...fact, undeliveredDocumentEvidence: true } : fact,
  );
}

/** Verify the allowlisted Apple on-device selection before opening a native owner. */
export function isAllowlistedDailyOnDeviceSelection(
  selected: Extract<
    import('./provider').SelectedAiResolution,
    { status: 'ready' }
  >,
  isOnDeviceProvider: (providerId: string) => boolean,
  appleModelId: string,
): boolean {
  return (
    !selected.remoteProcessing &&
    isOnDeviceProvider(selected.provider.id) &&
    selected.provider.capabilities.toolCalling &&
    selected.option.privacyBoundary === 'on-device' &&
    selected.option.availability.status === 'available' &&
    selected.option.provider === selected.provider &&
    selected.modelId === appleModelId &&
    selected.option.modelId === selected.modelId &&
    selected.selection.providerId === selected.provider.id &&
    selected.selection.modelId === selected.modelId &&
    selected.onDeviceSelectionWitness?.isCurrent() === true
  );
}

export interface DailyReportLocalToolInput {
  readonly selected: Extract<
    import('./provider').SelectedAiResolution,
    { status: 'ready' }
  >;
  readonly links?: import('./dailyLinkSession').DailyLinkAccess;
  readonly runId: string;
  readonly snapshot: DailyReportSnapshotResult;
  readonly factSourceIndexes: readonly (readonly number[])[];
  readonly completeProjectedIndexes?: readonly number[];
  readonly day: DailyReportCalendarWindow;
  readonly data: Pick<
    import('../../healthEvidence/localEvidenceData').LocalEvidenceData,
    'findIdentifiers'
  >;
  readonly current: () => boolean;
  readonly reprove: (
    signal: AbortSignal,
  ) => Promise<DailyReportSnapshotResult | null>;
  readonly open: import('./dailyReportTypes').DailyReportOpenNativeDocumentOwner;
}
