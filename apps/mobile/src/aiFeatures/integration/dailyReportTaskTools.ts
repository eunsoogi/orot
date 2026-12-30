import type { EvidenceBatch, EvidenceSearchTool } from '@orot/agent-runtime';
import type { JsonObject, JsonValue } from '@orot/model-runtime';
import { appDataReads } from '../../conversationTools/appDataReads';
import {
  canonicalHealthNumericAdmission,
  healthArgumentRejectionRule,
  reportReadRejection,
} from '../../conversationTools/healthArgumentCorrection';
import type { DailyReportSnapshotResult } from '../../healthEvidence/healthContext/dailyReportSnapshotResult';
import type { DailyReportCalendarWindow } from '../../healthEvidence/healthContext/dailyReportWindow';
import type { LocalEvidenceData } from '../../healthEvidence/localEvidenceData';
import { dailyScopedOrdinaryReadSession } from './dailyReportReadScopeProof';
import { executeDailyScopedRead } from './dailyReportSharedReadExecution';
import {
  dailyRequestedHealthWindow,
  dailyFactWindowRelation,
  DAILY_NO_MATCH_REASON,
  DAILY_OUT_OF_WINDOW_REASON,
} from './dailyReportReadPolicy';
import {
  offerDailyReportTools,
  parseDailyReportToolCall,
} from './dailyReportToolOffer';
import { stableJson } from './evidenceUtils';
import type { prepareDailyReportTaskEvidence } from './dailyReportTaskEvidence';
import type { SelectedAiResolution } from './provider';

type Seed = NonNullable<ReturnType<typeof prepareDailyReportTaskEvidence>>;
const object = (value: JsonValue | undefined) =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as JsonObject)
    : undefined;

/** Existing Daily same-day readers contribute checked batches to the common
 * graph, rather than invoking the model from inside a tool. */
export function bindDailyReportTaskTools(input: {
  selected: Extract<SelectedAiResolution, { status: 'ready' }>;
  extendedReadConsent?: boolean;
  snapshot: DailyReportSnapshotResult;
  factSourceIndexes: readonly (readonly number[])[];
  /** Prepared fact index to the ordinal this report's model was shown. */
  ordinals: ReadonlyMap<number, number>;
  day: DailyReportCalendarWindow;
  data: Pick<LocalEvidenceData, 'findIdentifiers'>;
  current(): boolean;
  reprove(signal: AbortSignal): Promise<DailyReportSnapshotResult | null>;
  seed: Seed;
}): readonly EvidenceSearchTool[] {
  const { selected, snapshot, day, factSourceIndexes: groups, seed } = input;
  if (!selected.provider.capabilities.toolCalling || !input.current())
    return [];
  const session = dailyScopedOrdinaryReadSession(snapshot, groups, day);
  const seedItems = new Map(
    seed.initialEvidence.items.map(item => [item.evidenceId, item]),
  );
  const facts = seed.facts.map(entry => entry.fact);
  const { definitions } = offerDailyReportTools({
    toolCalling: true,
    extendedReadConsent: input.extendedReadConsent === true,
    boundScope: day.identity.key,
    nativeToolIntegerMinimum:
      selected.provider.capabilities.nativeToolIntegerMinimum === true,
  });
  return definitions.flatMap((definition): EvidenceSearchTool[] => {
    const id = definition.name;
    if (id !== appDataReads.health && id !== appDataReads.personal) return [];
    const nativeMinimum =
      id === appDataReads.health &&
      selected.provider.capabilities.nativeToolIntegerMinimum === true;
    const parseInput = (value: unknown) => parseDailyReportToolCall(id, value);
    const admission =
      id === appDataReads.health
        ? canonicalHealthNumericAdmission(
            definition.inputSchema,
            parseInput,
            true,
            value =>
              reportReadRejection(
                healthArgumentRejectionRule(value, value),
                'daily-report',
              ),
          )
        : { inputSchema: definition.inputSchema, parseInput };
    return [
      {
        id,
        description: definition.description ?? id,
        ...admission,
        ...(nativeMinimum ? { nativeToolIntegerMinimum: true as const } : {}),
        sourceKind: 'personal_record',
        execution: 'local_read_only',
        async search(request) {
          const owns = () => !request.signal.aborted && input.current();
          const window =
            id === appDataReads.health
              ? dailyRequestedHealthWindow(day, request.input)
              : undefined;
          const batch = (
            items: EvidenceBatch['items'],
            gaps: readonly string[] = [],
            truncated = false,
            conflicts: readonly string[] = [],
            fullFactExtendsWindow = false,
          ): EvidenceBatch => ({
            items,
            conflicts,
            coverage: [
              {
                sourceKind: 'personal_record',
                searchedSourceIds: [
                  ...new Set(items.map(item => item.sourceId)),
                ],
                ...(window ? { requestedTimeRange: window.requested } : {}),
                ...(window?.effective &&
                items.length > 0 &&
                !truncated &&
                !fullFactExtendsWindow &&
                !conflicts.length
                  ? { coveredTimeRange: window.effective }
                  : {}),
                gaps: [
                  ...gaps,
                  ...(window?.effective &&
                  window.effective.toExclusive !== window.requested.toExclusive
                    ? ['daily_window_after_record_cutoff']
                    : []),
                  ...(fullFactExtendsWindow
                    ? ['returned_daily_fact_extends_beyond_requested_window']
                    : []),
                ],
                truncated,
                resultLimit: request.resultLimit,
                returnedCount: items.length,
              },
            ],
          });
          const mismatch = () =>
            batch([], [], false, ['daily_checked_read_source_changed']);
          if (!owns()) return { status: 'consent_required' };
          const latest = await input.reprove(request.signal).catch(() => null);
          if (!owns()) return { status: 'consent_required' };
          if (!latest || !session.matches(latest)) return mismatch();
          const checked = await executeDailyScopedRead(
            {
              day,
              fresh: latest,
              groups,
              admitted: session.admitted,
              facts,
              data: input.data,
              signal: request.signal,
              ordinals: input.ordinals,
            },
            id,
            request.input,
          );
          if (!owns()) return { status: 'consent_required' };
          const result = object(checked.result);
          const values = result?.items;
          if (!Array.isArray(values) || values.length !== checked.reads.length)
            return mismatch();
          if (!values.length) {
            const reason = result?.reason;
            if (
              reason !== DAILY_OUT_OF_WINDOW_REASON &&
              reason !== DAILY_NO_MATCH_REASON
            )
              return mismatch();
            // The reason and the report window, which every model already has.
            return { ...batch([], [reason]), readMetadata: result };
          }
          const items: EvidenceBatch['items'][number][] = [];
          for (const [i, read] of checked.reads
            .slice(0, request.resultLimit)
            .entries()) {
            const value = object(values[i]);
            const ordinal = input.ordinals.get(read.index);
            if (
              ordinal === undefined ||
              value?.index !== ordinal ||
              read.name !== id
            )
              return mismatch();
            const baseId = seed.facts[ordinal]?.evidenceIds[0];
            const base = baseId ? seedItems.get(baseId) : undefined;
            const refs = baseId ? seed.sourcesByAlias.get(baseId) : undefined;
            const members = groups[read.index]?.map(
              position => latest.sourceSnapshot.records[position],
            );
            if (
              !base ||
              !refs ||
              !members ||
              members.some(
                member =>
                  !member ||
                  !refs.some(ref => stableJson(ref) === stableJson(member)),
              ) ||
              refs.some(
                ref =>
                  !latest.sourceSnapshot.records.some(
                    row => stableJson(row) === stableJson(ref),
                  ),
              )
            )
              return mismatch();
            const exact =
              value.matchesInitialFact === true
                ? base
                : typeof value.text === 'string'
                  ? seed.registerProjection(ordinal, value.text, input.current)
                  : undefined;
            if (!exact) return mismatch();
            items.push(exact);
          }
          if (!owns()) return { status: 'consent_required' };
          session.used.push(...checked.reads.slice(0, request.resultLimit));
          const fullFactExtendsWindow =
            !!window?.effective &&
            checked.reads
              .slice(0, request.resultLimit)
              .some(
                read =>
                  !dailyFactWindowRelation(
                    latest,
                    groups[read.index]!,
                    window.effective!,
                  ).within,
              );
          return {
            ...batch(
              items,
              [],
              values.length > request.resultLimit,
              [],
              fullFactExtendsWindow,
            ),
            ...(result?.numericUnavailable
              ? {
                  readMetadata: {
                    numericUnavailable: result.numericUnavailable,
                  },
                }
              : {}),
          };
        },
      },
    ];
  });
}
