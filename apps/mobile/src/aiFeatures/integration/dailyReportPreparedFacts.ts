import { ANALYSIS_CONTEXT_TOKENS } from '@orot/agent-runtime';
import { dailyNativeContextWindow } from './dailyReportContextBudget';
import type { SelectedAiResolution } from './provider';
import { dailyReportSleepContext } from './dailyReportSleepContext';
import { dailyReportGuidance } from './dailyReportGuidance';
import { dailyReportActions } from './dailyReportActions';
import { dailyReportBehaviorInsights } from './dailyReportBehaviorInsights';
import { dailyReportPersonalBaseline } from './dailyReportPersonalBaseline';
import { dailyReportRevision } from './dailyReportSupplement';
import {
  conflictingDailyReportIndexes,
  incomparableDailyReportIndexes,
} from './dailyReportFacts';
import { dailyReportSensorFacts } from './dailyReportSensorFacts';
import { dailyReportPrimarySourceRecords } from '../../healthEvidence/healthContext/dailyReportSnapshotResult';
import { dailyReportProviderProjection } from './dailyReportProjection';
import { hasCompleteDailyObservationProjection } from './dailyReportReadPolicy';
import type { prepareReportCalendar } from './dailyReportSystemCalendar';
import type {
  DailyReportRunInput,
  DailyReportServiceRequest,
} from './dailyReportTypes';
import type { DailyReportCalendarWindow } from '../../healthEvidence/healthContext/dailyReportWindow';

type DailyFactsScope = {
  input: DailyReportRunInput;
  request: DailyReportServiceRequest;
  calendar: { context: DailyReportCalendarWindow };
  external: Awaited<ReturnType<typeof prepareReportCalendar>> | undefined;
};

/** Combine local facts and minimal plan facts while retaining separate source coverage. */
export async function prepareDailyReportFacts(
  { input, request, calendar, external }: DailyFactsScope,
  snapshot: Awaited<
    ReturnType<
      NonNullable<DailyReportRunInput['data']['readDailyReportSnapshot']>
    >
  >,
  selected: Extract<SelectedAiResolution, { status: 'ready' }>,
) {
  const proveProjection =
    !!input.openNativeDailyDocumentOwner &&
    dailyNativeContextWindow(selected) === ANALYSIS_CONTEXT_TOKENS;
  const conflicts = conflictingDailyReportIndexes(snapshot.values);
  const incomparable = incomparableDailyReportIndexes(snapshot.values);
  const sources = dailyReportPrimarySourceRecords(snapshot);
  const local = dailyReportSensorFacts(
    snapshot.values,
    sources,
    calendar.context.identity.timeZone,
  );
  const rawRequired = new Set([...conflicts, ...incomparable]);
  const required = local.sourceIndexes.flatMap((members, index) =>
    members.some(member => rawRequired.has(member)) ? [index] : [],
  );
  const sourceSnapshot = {
    ...snapshot.sourceSnapshot,
    revision: dailyReportRevision(
      snapshot.sourceSnapshot.revision,
      external,
      input.conversationSupplement,
    ),
    records: [
      ...snapshot.sourceSnapshot.records,
      ...(external ? [external.source] : []),
      ...(input.conversationSupplement?.records ?? []),
    ],
    coverage: [
      ...snapshot.sourceSnapshot.coverage,
      {
        source: 'system_calendar',
        status: external ? ('partial' as const) : ('unknown' as const),
        limitationCodes: [
          external
            ? 'planned_events_not_attendance'
            : request.scope.sourceIds
              ? 'calendar_scoped_out'
              : 'calendar_read_unavailable',
        ],
      },
      {
        source: 'calendar',
        status: calendar.context.partial
          ? ('partial' as const)
          : ('available' as const),
        limitationCodes: calendar.context.partial ? ['partial_day'] : [],
      },
      {
        source: 'report_selection',
        status: 'partial' as const,
        limitationCodes: ['selected_facts_only'],
      },
      ...(required.length
        ? [
            {
              source: 'record_conflicts',
              status: 'partial' as const,
              limitationCodes: [
                ...(conflicts.length ? ['conflicting_measurements'] : []),
                ...(incomparable.length ? ['incomparable_units'] : []),
                ...(required.length > 8 ? ['conflicting_records_omitted'] : []),
              ],
            },
          ]
        : []),
    ],
  };
  const baselineFacts = dailyReportPersonalBaseline(
    snapshot.values,
    snapshot.baselineValues ?? [],
    snapshot.sourceSnapshot.records,
    calendar.context.identity.timeZone,
  );
  baselineFacts.push(
    ...dailyReportBehaviorInsights(
      snapshot.values,
      snapshot.behaviorValues ?? [],
      snapshot.sourceSnapshot.records,
      calendar.context.identity.timeZone,
    ),
  );
  const sleepFacts = dailyReportSleepContext(
    snapshot.values,
    sources,
    calendar.context,
  );
  const guidance = [
    ...dailyReportGuidance(snapshot.values, sources),
    ...dailyReportActions(snapshot.values, sources),
  ].map(claim => ({
    ...claim,
    modelText: claim.text,
    role: 'guidance' as const,
  }));
  const facts = [
    ...local.facts,
    ...(external?.facts ?? []),
    ...(input.conversationSupplement?.facts ?? []),
    ...baselineFacts,
    ...sleepFacts,
    ...guidance,
  ];
  const providerFacts = await dailyReportProviderProjection(
    input.data,
    [
      ...snapshot.values,
      ...(snapshot.baselineValues ?? []),
      ...(snapshot.behaviorValues ?? []),
    ],
    facts,
    request.signal,
    undefined,
    proveProjection,
  );
  return {
    required,
    factSourceIndexes: local.sourceIndexes,
    sourceSnapshot,
    facts,
    baselineFacts,
    sleepFacts,
    completeProjectedIndexes: proveProjection
      ? local.facts.flatMap((fact, index) =>
          hasCompleteDailyObservationProjection(
            providerFacts[index]!,
            local.sourceIndexes[index]!.length,
            fact.sensorSummary?.sampleCount,
          )
            ? [index]
            : [],
        )
      : [],
    providerFacts: providerFacts.map(({ text }, index) => ({
      text,
      role:
        index >= facts.length - guidance.length
          ? ('guidance' as const)
          : ('evidence' as const),
    })),
  };
}
