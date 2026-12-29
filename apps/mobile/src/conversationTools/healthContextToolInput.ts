import type { JsonObject } from '@orot/model-runtime';
import { parseHealthNumericRequests } from '../healthEvidence/healthContext/numericRequest';
import { parseHealthContextScope } from '../healthEvidence/healthContext/scope';
import {
  HEALTH_CONTEXT_TOPICS,
  type HealthContextTopic,
} from '../healthEvidence/healthContext/types';
import { healthContextHeartRatePeriod } from './healthContextHeartRate';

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
  if (v.numeric !== undefined && !parseHealthNumericRequests(v.numeric))
    return undefined;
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
    // Keep the declared form: the graph checks this input against the
    // declaration again, and the reader decodes it.
    ...(v.numeric === undefined ? {} : { numeric: v.numeric as JsonObject }),
    ...(v.window ? { window: v.window as JsonObject } : {}),
  };
}

/** A fresh structured declaration can normalize either valid wire form without changing scope. */
export function canonicalHealthNumericInput(
  input: JsonObject | undefined,
): JsonObject | undefined {
  if (!input || input.numeric === undefined) return input;
  const numeric = parseHealthNumericRequests(input.numeric);
  return numeric ? { ...input, numeric } : undefined;
}
