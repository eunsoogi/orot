import { activeScopedHealthRun } from '../aiFeatures/integration/scopedHealthRunRegistry';
import type { ScopedHealthRun } from '../healthEvidence/healthContext/scopedHealthRun';
import { scopedHealthContextReader } from '../healthEvidence/healthContext/scopedHealthContextReader';
import type { ResolveHealthContextWindow } from '../healthEvidence/healthContext/availableWindow';
import type { EvidenceBatch, EvidenceSearchTool } from '@orot/agent-runtime';
import type { HealthContextReader } from '../healthEvidence/healthContext/reader';
import { healthContextTopicReader } from '../healthEvidence/healthContext/topicReader';
import type { HealthContextTrace } from '../healthEvidence/healthContext/trace';
import type {
  HealthContextTopic,
  HealthContextWindow,
} from '../healthEvidence/healthContext/types';
import type { HealthContextDetail } from '../healthEvidence/healthContext/projection';
import { recentHealthContextWindow } from '../healthEvidence/healthContext/window';
import { parseHealthContextScope } from '../healthEvidence/healthContext/scope';
import type { LocalEvidenceReferenceRegistry } from '../aiFeatures/integration/evidenceRegistry';
import { providerDiagnostic } from '../providers/diagnostics';
import { registerHealthContextEvidence } from '../aiFeatures/integration/healthContextEvidence';
import { refreshHealthContextRead } from '../aiFeatures/integration/refreshHealthContextRead';
import { jsonByteLength } from '../aiFeatures/integration/evidenceUtils';
import { parseHealthNumericRequests } from '../healthEvidence/healthContext/numericRequest';
import { healthContextToolDefinition } from './healthContextToolDefinition';
import { healthContextSizeGaps } from './healthContextSizeGaps';
import { parseHealthContextToolInput } from './healthContextToolInput';
import {
  healthContextHeartRatePeriod,
  searchHealthContextHeartRate,
} from './healthContextHeartRate';
import {
  healthContextPeriodGaps,
  periodCoverage,
  withinAllowedPeriod,
} from './healthContextBoundedPeriod';
import { withRepeatedPeriods } from './repeatedPeriodFindings';
import { deviceTimeZone } from '../i18n/civilTime';

/** Model-selected period aggregation is separate from ranked raw-record drilldown. Nothing is preloaded before a tool call. */
export function createHealthContextTool(
  read: HealthContextReader,
  registry: LocalEvidenceReferenceRegistry,
  feature: 'disease' | 'rag' | 'visit' = 'disease',
  refreshUnexposed = false,
  resolveWindow?: ResolveHealthContextWindow,
  compactReport = feature !== 'rag',
  heartRateCategories = feature === 'rag',
  ownedRun?: ScopedHealthRun,
): EvidenceSearchTool {
  const parse = (value: unknown) =>
    parseHealthContextToolInput(value, feature === 'rag', heartRateCategories);
  return withRepeatedPeriods({
    ...healthContextToolDefinition(feature, heartRateCategories),
    parseInput: parse,
    async search(request) {
      const input = parse(request.input);
      if (!input || request.signal.aborted)
        throw new Error('Invalid or cancelled health context request.');
      providerDiagnostic(feature, 'data', 'context_started');
      const items: EvidenceBatch['items'][number][] = [];
      const gaps: string[] = [];
      const { timeRange } = request.allowedScope;
      let actualWindow: HealthContextWindow | undefined;
      let truncated = false;
      const omit = (gap: string) => {
        gaps.push(gap);
        truncated = true;
      };
      const batch = (): EvidenceBatch => ({
        items,
        coverage: [
          {
            sourceKind: 'personal_record',
            searchedSourceIds: items.map(item => item.sourceId),
            gaps,
            truncated,
            ...periodCoverage(
              timeRange,
              items.length > 0 && !truncated ? actualWindow : undefined,
            ),
            resultLimit: request.resultLimit,
            returnedCount: items.length,
          },
        ],
        conflicts: [],
      });
      // A whole-period aggregate cannot safely satisfy a source-only authorization.
      // Explicitly defer to the scoped raw-record tool instead of silently widening access.
      if (
        !request.allowedScope.sourceKinds.includes('personal_record') ||
        request.allowedScope.sourceIds
      ) {
        omit(
          'period_context_requires_unrestricted_personal_record_scope_use_scoped_raw_search',
        );
        return batch();
      }
      const run = ownedRun ?? activeScopedHealthRun(registry);
      const heartRate = healthContextHeartRatePeriod(input.window);
      if (heartRate)
        return searchHealthContextHeartRate(
          read,
          registry,
          heartRate,
          request,
          run,
        );
      const requested = input.window
        ? parseHealthContextScope({
            kind: 'health_context_period',
            version: 1,
            topic: 'medications',
            window: input.window,
          })!.window
        : input.days !== undefined
          ? recentHealthContextWindow(
              input.days as number,
              timeRange?.toExclusive,
            )
          : timeRange
            ? { ...timeRange, timeZone: deviceTimeZone() }
            : resolveWindow
              ? await resolveWindow(request.signal)
              : undefined;
      if (requested === undefined)
        throw new Error(
          'An explicit health context period is required when availability cannot be resolved.',
        );
      if (requested === null) return batch();
      // A period-bound run reads only the part of the request inside its bound.
      const bounded = withinAllowedPeriod(requested, timeRange);
      if (!bounded) {
        gaps.push(healthContextPeriodGaps.outside);
        return batch();
      }
      if (bounded.limited) gaps.push(healthContextPeriodGaps.limited);
      const window = bounded.period;
      let current = window;
      actualWindow = current;
      const topics = [...new Set(input.topics as HealthContextTopic[])];
      // Custom readers retain the original per-topic read and refresh order.
      const activeRead = run
        ? (scopedHealthContextReader(read, run) ?? read)
        : read;
      if (run && activeRead === read) run.trackRead(undefined);
      const topicRead = healthContextTopicReader(activeRead);
      const trace: HealthContextTrace = (phase, status) =>
        providerDiagnostic(feature, 'data', `context_${phase}_${status}`);
      let next = 0;
      while (next < topics.length) {
        if (items.length >= request.resultLimit) {
          omit('topic_result_limit_reached');
          break;
        }
        // Topics past the remaining result capacity are not read. A topic
        // removed for payload size frees capacity for the next read.
        const capacity = request.resultLimit - items.length;
        const size = topicRead && Number.isSafeInteger(capacity) ? capacity : 1;
        const chunk = topics.slice(next, next + size);
        // Resolve a moving period only once. Any later chunks, the durable
        // locator and same-turn freshness reads must use the actual period.
        const moving =
          next === 0 && !input.window && !timeRange
            ? ((input.days as number | undefined) ?? 'available')
            : undefined;
        next += chunk.length;
        const reports = topicRead
          ? await topicRead(current, chunk, request.signal, trace, moving)
          : [await activeRead(window, chunk, request.signal, trace)];
        if (moving !== undefined && topicRead)
          actualWindow = current = reports[0]!.window;
        for (const [index, topic] of chunk.entries()) {
          const report = reports[index]!;
          const scope = {
            kind: 'health_context_period',
            version: 1,
            topic,
            window: current,
          } as const;
          const item = registerHealthContextEvidence({
            registry,
            read,
            scopedRun: run,
            report:
              !run && feature === 'rag' && refreshUnexposed
                ? await refreshHealthContextRead({
                    initial: report,
                    read: activeRead,
                    signal: request.signal,
                    scope,
                  })
                : report,
            scope,
            detail: input.detail as HealthContextDetail,
            // Compact only the requested report projection. Its full snapshot
            // still owns the revision, source and same-turn freshness checks.
            compactReport,
            numeric: parseHealthNumericRequests(input.numeric),
            boundedPeriod: timeRange !== undefined,
          });
          items.push(item);
          // Legacy bounded callers keep their envelope allowance; interactive work
          // retains complete topics and lets the selected provider report its capacity.
          if (
            request.executionLimits !== 'unbounded' &&
            jsonByteLength(batch()) > request.maxPayloadBytes
          ) {
            items.pop();
            omit(healthContextSizeGaps.topics);
          }
        }
      }
      providerDiagnostic(feature, 'data', 'context_selected');
      return batch();
    },
  });
}
