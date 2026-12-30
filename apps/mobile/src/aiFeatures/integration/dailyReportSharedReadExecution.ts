import type { JsonObject, JsonValue } from '@orot/model-runtime';
import {
  unavailableNumericFacts,
  parseHealthNumericRequests,
} from '../../healthEvidence/healthContext/numericRequest';
import { appDataReads } from '../../conversationTools/appDataReads';
import type { DailyReportSnapshotResult } from '../../healthEvidence/healthContext/dailyReportSnapshotResult';
import type { DailyReportCalendarWindow } from '../../healthEvidence/healthContext/dailyReportWindow';
import type { HealthContextTopic } from '../../healthEvidence/healthContext/types';
import type { LocalEvidenceData } from '../../healthEvidence/localEvidenceData';
import type { LocalHealthEvidenceRecord } from '../../healthEvidence/localEvidenceQueries';
import type { ReportModelFact } from './dailyReportModelAnalysis';
import {
  DAILY_NO_MATCH_REASON,
  dailyOutOfWindowResult,
  isHealthRequestInDailyWindow,
  dailyRequestedHealthWindow,
  dailyFactWindowRelation,
  projectDailyRead,
  queryMentionsOutOfWindowDate,
  type DailyRead,
} from './dailyReportReadPolicy';

function recordTopic(value: LocalHealthEvidenceRecord): HealthContextTopic {
  if (
    value.kind === 'dose_event' ||
    value.kind === 'medication_definition' ||
    value.kind === 'medication_assertion'
  )
    return 'medications';
  if (value.kind === 'symptom_entry') return 'symptoms';
  if (value.kind === 'health_observation') {
    const concept = value.record.concept.toLowerCase();
    if (concept.includes('sleep')) return 'sleep';
    if (/step|workout|active_energy|distance|exercise/u.test(concept))
      return 'activity';
  }
  return 'measurements';
}

const GENERAL_QUERY =
  /^(?:all|today|summary|daily|records?|health|check|verify|오늘|전체|요약|기록)$/iu;

function matchesPersonalQuery(
  query: string,
  kind: string,
  text: string,
): boolean {
  const normalized = query.trim().toLowerCase();
  if (!normalized || GENERAL_QUERY.test(normalized)) return true;
  const haystack = `${kind} ${text}`.toLowerCase();
  const tokens = normalized.split(/[\s,.;:!?/]+/u).filter(Boolean);
  if (tokens.some(token => haystack.includes(token))) return true;
  if (kind === 'symptom_entry' && /symptom|증상|통증|불편/u.test(normalized))
    return true;
  if (
    kind === 'appointment' &&
    /appointment|visit|plan|schedule|진료|일정|예약/u.test(normalized)
  )
    return true;
  if (
    kind === 'dose_event' &&
    /dose|med|medication|복약|복용|약/u.test(normalized)
  )
    return true;
  if (
    kind === 'transcript_segment' &&
    /transcript|recording|녹음|전사/u.test(normalized)
  )
    return true;
  if (
    kind === 'health_observation' &&
    /observation|heart|blood|sleep|step|weight|vital|측정|심박|혈압|수면|걸음/u.test(
      normalized,
    )
  )
    return true;
  return false;
}

export interface DailyReadExecutionContext {
  readonly day: DailyReportCalendarWindow;
  readonly fresh: DailyReportSnapshotResult;
  readonly groups: readonly (readonly number[])[];
  readonly admitted: ReadonlyMap<number, DailyRead>;
  readonly facts: readonly ReportModelFact[];
  readonly data: Pick<LocalEvidenceData, 'findIdentifiers'>;
  readonly signal: AbortSignal;
  /** Maps canonical prepared fact indexes to the ordinals the model was shown. */
  readonly ordinals: ReadonlyMap<number, number>;
}

/** Shared projection loop for window-bound same-day health and personal reads. */
async function collectProjectedDailyReads(
  ctx: DailyReadExecutionContext,
  toolName: typeof appDataReads.health | typeof appDataReads.personal,
  matches: (
    first: LocalHealthEvidenceRecord,
    members: readonly number[],
    initialText: string,
  ) => boolean,
): Promise<{ result: JsonObject; reads: DailyRead[] }> {
  const items: JsonValue[] = [];
  const reads: DailyRead[] = [];
  for (const read of ctx.admitted.values()) {
    if (read.name !== toolName) continue;
    const exposedIndex = ctx.ordinals.get(read.index);
    if (
      exposedIndex === undefined ||
      ctx.facts[exposedIndex]?.role !== 'evidence'
    )
      continue;
    const members = ctx.groups[read.index];
    const first = members ? ctx.fresh.values[members[0]!] : undefined;
    if (!members || !first) continue;
    const initialText = ctx.facts[exposedIndex]?.text ?? '';
    if (!matches(first, members, initialText)) continue;
    const item = await projectDailyRead(
      read,
      ctx.fresh,
      ctx.groups,
      ctx.day,
      ctx.data,
      ctx.signal,
      initialText,
    );
    if (!item) continue;
    reads.push(read);
    items.push({ ...item, index: exposedIndex });
  }
  return {
    result: items.length
      ? { items }
      : { items: [], reason: DAILY_NO_MATCH_REASON },
    reads,
  };
}

/** Execute `local-health-context` or `local-personal-records` against the re-proven same-day snapshot. */
export async function executeDailyScopedRead(
  ctx: DailyReadExecutionContext,
  toolName: string,
  parsed: JsonObject,
): Promise<{ result: JsonValue; reads: DailyRead[] }> {
  if (toolName === appDataReads.health) {
    if (!isHealthRequestInDailyWindow(ctx.day, parsed))
      return { result: dailyOutOfWindowResult(ctx.day), reads: [] };
    const topics = new Set(
      (parsed.topics as readonly HealthContextTopic[] | undefined) ?? [],
    );
    const window = dailyRequestedHealthWindow(ctx.day, parsed)?.effective;
    const checked = await collectProjectedDailyReads(
      ctx,
      appDataReads.health,
      (first, members) =>
        (!topics.size || topics.has(recordTopic(first))) &&
        (!window ||
          dailyFactWindowRelation(ctx.fresh, members, window).overlaps),
    );
    // This same-day snapshot exposes exact admitted facts, not completed-day
    // numeric series. Report the existing typed limitation instead of silently
    // pretending an ordinary fact answers a comparison or threshold count.
    const requested = parseHealthNumericRequests(parsed.numeric);
    const missing = unavailableNumericFacts(requested, {}).numericUnavailable;
    return missing
      ? {
          ...checked,
          result: {
            ...checked.result,
            numericUnavailable: {
              ...(missing.comparison ? { comparison: missing.comparison } : {}),
              ...(missing.threshold ? { threshold: missing.threshold } : {}),
            },
          },
        }
      : checked;
  }
  const query = String(parsed.query ?? '');
  if (queryMentionsOutOfWindowDate(ctx.day, query))
    return { result: dailyOutOfWindowResult(ctx.day), reads: [] };
  return collectProjectedDailyReads(
    ctx,
    appDataReads.personal,
    (first, _members, initialText) =>
      matchesPersonalQuery(query, first.kind, initialText),
  );
}

/** Select the matching unquoted same-day document span for `local-medical-documents`. */
export function selectDailyDocumentRead(
  day: DailyReportCalendarWindow,
  admitted: ReadonlyMap<number, DailyRead>,
  quotedIndexes: ReadonlySet<number>,
  query: string,
):
  | { status: 'out_of_window'; result: JsonValue }
  | { status: 'empty'; result: JsonValue }
  | { status: 'span'; read: DailyRead } {
  if (queryMentionsOutOfWindowDate(day, query))
    return { status: 'out_of_window', result: dailyOutOfWindowResult(day) };
  const spans = [...admitted.values()].filter(
    read =>
      read.name === appDataReads.documents &&
      read.span &&
      !quotedIndexes.has(read.index),
  );
  if (!spans.length)
    return {
      status: 'empty',
      result: { items: [], reason: DAILY_NO_MATCH_REASON },
    };
  const tokens = query
    .trim()
    .toLowerCase()
    .split(/[\s,.;:!?/]+/u)
    .filter(Boolean);
  const matched =
    spans.find(read => {
      const meta = (
        read.span!.metadata +
        ' ' +
        (read.span!.parentMetadata?.metadata ?? '')
      ).toLowerCase();
      return tokens.some(token => meta.includes(token));
    }) ?? spans[0]!;
  return { status: 'span', read: matched };
}
