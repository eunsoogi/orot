import type { ResolveHealthContextWindow } from '../healthEvidence/healthContext/availableWindow';
import type { EvidenceBatch, EvidenceSearchTool } from '@orot/agent-runtime';
import type { JsonObject } from '@orot/model-runtime';
import type { HealthContextReader } from '../healthEvidence/healthContext/reader';
import { healthContextTopicReader } from '../healthEvidence/healthContext/topicReader';
import type { HealthContextTrace } from '../healthEvidence/healthContext/trace';
import {
  HEALTH_CONTEXT_TOPICS,
  type HealthContextTopic,
  type HealthContextWindow,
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
import {
  healthContextHeartRatePeriod,
  searchHealthContextHeartRate,
} from './healthContextHeartRate';

/** A request can prove its exact canonical scope before asking for local access. */
export function parseHealthContextToolInput(
  value: unknown,
  allowDoseHistory: boolean,
  allowHeartRate = allowDoseHistory,
): JsonObject | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    return undefined;
  const v = value as Record<string, unknown>;
  if (
    Object.keys(v).some(
      key => !['days', 'topics', 'detail', 'window', 'numeric'].includes(key),
    ) ||
    (v.days !== undefined &&
      (typeof v.days !== 'number' ||
        !Number.isSafeInteger(v.days) ||
        v.days < 1)) ||
    (v.detail !== undefined &&
      (typeof v.detail !== 'string' ||
        !['summary', 'weekly', 'daily'].includes(v.detail))) ||
    (v.topics !== undefined &&
      (!Array.isArray(v.topics) ||
        !v.topics.length ||
        v.topics.length > 5 ||
        v.topics.some(
          topic => !HEALTH_CONTEXT_TOPICS.includes(topic as HealthContextTopic),
        )))
  )
    return undefined;
  // A heart-rate category is a measurement read over the same explicit window.
  const { heartRate, ...period } =
    v.window && typeof v.window === 'object' && !Array.isArray(v.window)
      ? (v.window as Record<string, unknown>)
      : { heartRate: undefined };
  const numeric = parseHealthNumericRequests(v.numeric);
  if (v.numeric !== undefined && !numeric) return undefined;
  const scope =
    v.window === undefined
      ? undefined
      : parseHealthContextScope({
          kind: 'health_context_period',
          version: 1,
          topic: 'medications',
          window: heartRate === undefined ? v.window : period,
        });
  // Explicit clinical periods are available to every feature; dose history
  // and heart-rate categories remain Conversation-only.
  if (
    v.window !== undefined &&
    (v.days !== undefined ||
      !scope ||
      (!allowDoseHistory && scope.window.doseHistory) ||
      (scope.window.doseHistory &&
        v.topics !== undefined &&
        (v.topics as unknown[]).some(topic => topic !== 'medications')))
  )
    return undefined;
  if (
    heartRate !== undefined &&
    (!allowHeartRate ||
      scope?.window.doseHistory ||
      !healthContextHeartRatePeriod(v.window) ||
      (v.topics !== undefined &&
        (v.topics as unknown[]).some(topic => topic !== 'measurements')))
  )
    return undefined;
  return {
    ...(v.days === undefined ? {} : { days: v.days as number }),
    topics:
      (v.topics as string[]) ??
      (scope?.window.doseHistory
        ? ['medications']
        : heartRate !== undefined
          ? ['measurements']
          : [...HEALTH_CONTEXT_TOPICS]),
    detail: v.detail ?? 'summary',
    ...(numeric ? { numeric } : {}),
    ...(v.window ? { window: v.window as JsonObject } : {}),
  };
}

/** Model-selected period aggregation is separate from ranked raw-record drilldown. Nothing is preloaded before a tool call. */
export function createHealthContextTool(
  read: HealthContextReader,
  registry: LocalEvidenceReferenceRegistry,
  feature: 'disease' | 'rag' | 'visit' = 'disease',
  refreshUnexposed = false,
  resolveWindow?: ResolveHealthContextWindow,
  compactReport = feature !== 'rag',
  heartRateCategories = feature === 'rag',
): EvidenceSearchTool {
  const parse = (value: unknown) =>
    parseHealthContextToolInput(value, feature === 'rag', heartRateCategories);
  return {
    ...healthContextToolDefinition(feature, heartRateCategories),
    parseInput: parse,
    async search(request) {
      const input = parse(request.input);
      if (!input || request.signal.aborted)
        throw new Error('Invalid or cancelled health context request.');
      providerDiagnostic(feature, 'data', 'context_started');
      const items: EvidenceBatch['items'][number][] = [];
      const gaps: string[] = [];
      const batch = (): EvidenceBatch => ({
        items,
        coverage: [
          {
            sourceKind: 'personal_record',
            searchedSourceIds: items.map(item => item.sourceId),
            gaps,
            truncated: gaps.length > 0,
            resultLimit: request.resultLimit,
            returnedCount: items.length,
          },
        ],
        conflicts: [],
      });
      // A whole-period aggregate cannot safely satisfy a source-only or narrower instant authorization.
      // Explicitly defer to the scoped raw-record tool instead of silently widening access.
      if (
        !request.allowedScope.sourceKinds.includes('personal_record') ||
        request.allowedScope.sourceIds ||
        request.allowedScope.timeRange
      ) {
        gaps.push(
          'period_context_requires_unrestricted_personal_record_scope_use_scoped_raw_search',
        );
        return batch();
      }
      const heartRate = healthContextHeartRatePeriod(input.window);
      if (heartRate)
        return searchHealthContextHeartRate(read, registry, heartRate, request);
      const window = input.window
        ? parseHealthContextScope({
            kind: 'health_context_period',
            version: 1,
            topic: 'medications',
            window: input.window,
          })!.window
        : input.days !== undefined
          ? recentHealthContextWindow(input.days as number)
          : resolveWindow
            ? await resolveWindow(request.signal)
            : undefined;
      if (window === undefined)
        throw new Error(
          'An explicit health context period is required when availability cannot be resolved.',
        );
      if (window === null) return batch();
      let actualWindow: HealthContextWindow = window;
      const topics = [...new Set(input.topics as HealthContextTopic[])];
      // Custom readers retain the original per-topic read and refresh order.
      const topicRead = healthContextTopicReader(read);
      const trace: HealthContextTrace = (phase, status) =>
        providerDiagnostic(feature, 'data', `context_${phase}_${status}`);
      let next = 0;
      while (next < topics.length) {
        if (items.length >= request.resultLimit) {
          gaps.push('topic_result_limit_reached');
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
          next === 0 && !input.window
            ? ((input.days as number | undefined) ?? 'available')
            : undefined;
        next += chunk.length;
        const reports = topicRead
          ? await topicRead(actualWindow, chunk, request.signal, trace, moving)
          : [await read(window, chunk, request.signal, trace)];
        if (moving !== undefined && topicRead)
          actualWindow = reports[0]!.window;
        for (const [index, topic] of chunk.entries()) {
          const report = reports[index]!;
          const scope = {
            kind: 'health_context_period',
            version: 1,
            topic,
            window: actualWindow,
          } as const;
          const item = registerHealthContextEvidence({
            registry,
            read,
            report:
              feature === 'rag' && refreshUnexposed
                ? await refreshHealthContextRead({
                    initial: report,
                    read,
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
          });
          items.push(item);
          // Legacy bounded callers keep their envelope allowance; interactive work
          // retains complete topics and lets the selected provider report its capacity.
          if (
            request.executionLimits !== 'unbounded' &&
            jsonByteLength(batch()) > request.maxPayloadBytes
          ) {
            items.pop();
            gaps.push(
              'period_detail_exceeds_payload_limit_choose_fewer_topics_or_summary',
            );
          }
        }
      }
      providerDiagnostic(feature, 'data', 'context_selected');
      return batch();
    },
  };
}
