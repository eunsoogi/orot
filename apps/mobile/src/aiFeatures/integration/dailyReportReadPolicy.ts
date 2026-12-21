import type { JsonObject, JsonValue } from '@orot/model-runtime';
import { appDataReads } from '../../conversationTools/appDataReads';
import type { DailyReportSnapshotResult } from '../../healthEvidence/healthContext/dailyReportSnapshotResult';
import {
  dailyReportSourceRecordIsAvailable,
  type DailyReportCalendarWindow,
} from '../../healthEvidence/healthContext/dailyReportWindow';
import type { LocalEvidenceData } from '../../healthEvidence/localEvidenceData';
import {
  admittedSpan,
  maxSupplementBytes,
} from './dailyReportDocumentSupplementSource';
import { dailyReportDocumentPreviewLimit } from './dailyReportDocumentFacts';
import { dailyReportProviderFacts } from './dailyReportProjection';
import { dailyReportSensorFacts } from './dailyReportSensorFacts';
import { stableJson, utf8ByteLength } from './evidenceUtils';

type Read = (typeof appDataReads)[keyof typeof appDataReads];

/**
 * Every shared app-data read has an explicit Daily Summary decision resolved
 * through `offerConversationTools` (#3938, #3942). No `requires-…`
 * placeholder remains: each read is either offered bound to the report day
 * window or excluded by a declared precondition (`read-consent`, catalog
 * presence, or `search-consent`).
 */
export const dailyReadPolicy = {
  [appDataReads.health]: 'offered-window-bound',
  [appDataReads.personal]: 'offered-window-bound',
  [appDataReads.documents]: 'offered-on-device-read-consent',
  [appDataReads.memory]: 'offered-on-device-read-consent',
  [appDataReads.generated]: 'offered-with-summary-catalog',
  [appDataReads.conversation]: 'offered-with-conversation-catalog',
  [appDataReads.research]: 'offered-with-research-catalog',
  [appDataReads.personalSource]: 'offered-with-artifact-catalog',
  [appDataReads.memorySource]: 'offered-with-artifact-catalog',
} as const satisfies Record<Read, string>;

export const DAILY_OUT_OF_WINDOW_REASON =
  'requested_window_outside_daily_report_window';
export const DAILY_NO_MATCH_REASON =
  'no_matching_records_in_daily_report_window';

/** Stated empty result when a tool asks for data outside the report's authorized day window. */
export function dailyOutOfWindowResult(
  day: DailyReportCalendarWindow,
): JsonValue {
  return {
    items: [],
    status: 'out_of_window',
    reason: DAILY_OUT_OF_WINDOW_REASON,
    authorizedWindow: {
      localDate: day.identity.localDate,
      timeZone: day.identity.timeZone,
      fromInclusive: day.interval.fromInclusive,
      toExclusive: day.effectiveCutoff,
    },
  };
}

/** Reject any health-context request whose relative day count or explicit window
 * reaches outside the report's authorized calendar day `[fromInclusive, effectiveCutoff)`. */
export function isHealthRequestInDailyWindow(
  day: DailyReportCalendarWindow,
  parsed: JsonObject,
): boolean {
  if (typeof parsed.days === 'number' && parsed.days > 1) return false;
  const window = parsed.window as
    { fromInclusive?: string; toExclusive?: string } | undefined;
  if (!window) return true;
  const reqFrom = Date.parse(window.fromInclusive ?? '');
  const reqTo = Date.parse(window.toExclusive ?? '');
  const dayFrom = Date.parse(day.interval.fromInclusive);
  const dayTo = Date.parse(day.interval.toExclusive);
  const cutoff = Date.parse(day.effectiveCutoff);
  if (
    !Number.isFinite(reqFrom) ||
    !Number.isFinite(reqTo) ||
    !Number.isFinite(dayFrom) ||
    !Number.isFinite(dayTo) ||
    !Number.isFinite(cutoff) ||
    reqFrom >= reqTo
  )
    return false;
  return reqFrom >= dayFrom && reqTo <= dayTo && reqFrom < cutoff;
}

const ISO_DATE_PATTERN = /\b(\d{4}-\d{2}-\d{2})\b/gu;

/** Detect an explicit ISO calendar date in a search query that points outside the report day. */
export function queryMentionsOutOfWindowDate(
  day: DailyReportCalendarWindow,
  query: string,
): boolean {
  for (const match of query.matchAll(ISO_DATE_PATTERN)) {
    if (match[1] && match[1] !== day.identity.localDate) return true;
  }
  return false;
}

type Groups = readonly (readonly number[])[];
export function dailyReadAt(
  snapshot: DailyReportSnapshotResult,
  groups: Groups,
  day: DailyReportCalendarWindow,
  index: number,
) {
  const members = groups[index];
  if (!members?.length || new Set(members).size !== members.length) return;
  const first = snapshot.values[members[0]!];
  if (!first) return;
  for (const position of members) {
    const value = snapshot.values[position];
    const receipt = snapshot.sourceSnapshot.records[position];
    const binding = snapshot.lineage[position];
    if (
      !value ||
      value.kind !== first.kind ||
      !receipt ||
      !binding ||
      receipt.contextRole ||
      receipt.source !== value.kind ||
      receipt.recordId !== value.record.id ||
      binding.kind !== value.kind ||
      binding.source !== receipt.source ||
      binding.localId !== value.record.id ||
      binding.recordId !== receipt.recordId ||
      !receipt.revision ||
      binding.revision !== receipt.revision ||
      !dailyReportSourceRecordIsAvailable(receipt, day)
    )
      return;
  }
  const span = admittedSpan(snapshot, groups, day, index);
  if (span)
    return { name: appDataReads.documents, index, stamp: span.stamp, span };
  const name =
    first.kind === 'health_observation'
      ? appDataReads.health
      : members.length === 1 &&
          (first.kind === 'appointment' ||
            first.kind === 'symptom_entry' ||
            first.kind === 'dose_event' ||
            first.kind === 'transcript_segment')
        ? appDataReads.personal
        : undefined;
  if (!name) return;
  return {
    name,
    index,
    stamp: stableJson([
      snapshot.sourceSnapshot.deletionGeneration,
      members.map(position => snapshot.sourceSnapshot.records[position]),
    ]),
    span: undefined,
  };
}
export type DailyRead = NonNullable<ReturnType<typeof dailyReadAt>>;

/** Rebuild from the fresh DB read. Never unfold a sensor group, expose raw IDs,
 * or use the model's index as a row offset. */
export async function projectDailyRead(
  read: DailyRead,
  fresh: DailyReportSnapshotResult,
  groups: Groups,
  data: Pick<LocalEvidenceData, 'findIdentifiers'>,
  signal: AbortSignal,
  initialFactText?: string,
): Promise<
  | { index: number; text: string }
  | { index: number; text: string; kind: string; sourceCount: number }
  | {
      index: number;
      kind: string;
      sourceCount: number;
      matchesInitialFact: true;
    }
  | undefined
> {
  const values = [
    ...fresh.values,
    ...(fresh.baselineValues ?? []),
    ...(fresh.behaviorValues ?? []),
  ];
  const { span, index } = read;
  if (span) {
    const [prefix, full] = await dailyReportProviderFacts(
      data,
      values,
      [
        { modelText: span.text.slice(0, dailyReportDocumentPreviewLimit) },
        { modelText: span.text },
      ],
      signal,
      '[local identifier withheld]',
    );
    // A redaction crossing the preview boundary must not reveal a fragment.
    if (!prefix || !full || !full.text.startsWith(prefix.text)) return;
    const text = full.text.slice(prefix.text.length).trim();
    return text && utf8ByteLength(text) <= maxSupplementBytes
      ? { index, text }
      : undefined;
  }
  const local = dailyReportSensorFacts(
    fresh.values,
    fresh.sourceSnapshot.records,
  );
  const fact = local.facts[index];
  const members = local.sourceIndexes[index];
  if (!fact || !members || stableJson(members) !== stableJson(groups[index]))
    return;
  const [item] = await dailyReportProviderFacts(
    data,
    values,
    [fact],
    signal,
    '[local identifier withheld]',
  );
  if (!item?.text.trim() || utf8ByteLength(item.text) > maxSupplementBytes)
    return;
  const kind = fresh.values[members[0]!]!.kind;
  const key = { index, kind, sourceCount: members.length };
  // The initial request already carries this exact redacted text under this
  // index. Reproof and redaction still run anew before confirming equality.
  return item.text === initialFactText
    ? { ...key, matchesInitialFact: true }
    : { ...key, text: item.text };
}

/** A normal callback can add a scoped count or a redacted value. Only a
 * verbatim admitted fact that also represents its full selected count needs
 * neither. The snapshot reader validates the observation kind and identities. */
export function hasCompleteDailyObservationProjection(
  projection: { text: string; verbatim: boolean },
  count: number,
  sampleCount?: number,
) {
  return (
    projection.verbatim &&
    (count === 1 || (count > 1 && sampleCount === count)) &&
    projection.text.trim() !== '' &&
    utf8ByteLength(projection.text) <= maxSupplementBytes
  );
}
