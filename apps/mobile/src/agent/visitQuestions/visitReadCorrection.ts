import type { EvidenceSearchTool } from '@orot/agent-runtime';
import type { JsonObject } from '@orot/model-runtime';
import { stableJson } from '../../aiFeatures/integration/evidenceUtils';
import { localQueryDefinition } from '../../conversationTools/evidenceSearchQuery';
import {
  dayFormatter,
  dayStart,
} from '../../healthEvidence/healthContext/calendarDate';
import {
  HEALTH_CONTEXT_TOPICS,
  type HealthContextTopic,
} from '../../healthEvidence/healthContext/types';
import { recentHealthContextWindow } from '../../healthEvidence/healthContext/window';
import { asQuestionObject } from './questionShape';

/** Milliseconds since the epoch, [from, to). */
type Bounds = { readonly from: number; readonly to: number };
type Period = 'all' | Bounds | undefined;

const instant =
  /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?)?(Z|[+-]\d{2}:?\d{2})?$/;

/** Reads the instant a model meant when only its calendar day or offset is
 * wrong. A day past the end of its month is the last day for a start and the
 * next month's first day for an end, so either reading stays inside the
 * bounds. Text without an offset uses the zone named in the same request. */
function boundary(value: unknown, edge: 'from' | 'to', timeZone: unknown) {
  const match = typeof value === 'string' ? instant.exec(value) : null;
  if (!match) return NaN;
  const [year, month, day, hour, minute, second] = match
    .slice(1, 7)
    .map(part => Number(part ?? 0)) as [
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  if (month < 1 || month > 12 || day < 1 || day > 31) return NaN;
  if (hour > 23 || minute > 59 || second > 59) return NaN;
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const midnight = Date.UTC(
    year,
    month - 1,
    edge === 'from' ? Math.min(day, lastDay) : day,
  );
  const clock = ((hour * 60 + minute) * 60 + second) * 1000;
  const offset = match[7];
  if (offset === undefined) {
    if (typeof timeZone !== 'string') return NaN;
    const date = new Date(midnight).toISOString().slice(0, 10);
    return dayStart(date, dayFormatter(timeZone)) + clock;
  }
  if (offset === 'Z') return midnight + clock;
  const minutes = Number(offset.slice(1, 3)) * 60 + Number(offset.slice(-2));
  return midnight + clock - (offset[0] === '-' ? -1 : 1) * minutes * 60_000;
}

function recent(days: number): Bounds {
  const window = recentHealthContextWindow(days);
  return {
    from: Date.parse(window.fromInclusive),
    // A recent period ends now. The corrected read is made slightly later, and
    // the added day holds no further records.
    to: Date.parse(window.toExclusive) + 86_400_000,
  };
}

/** Undefined means that the request names a period which cannot be recognized. */
function requestedPeriod(input: Record<string, unknown>): Period {
  try {
    return recognizedPeriod(input);
  } catch {
    // An unknown time zone leaves the bounds unrecognized.
    return undefined;
  }
}

function recognizedPeriod(input: Record<string, unknown>): Period {
  const { period, ...flat } = input;
  const scope = Object.hasOwn(input, 'period')
    ? asQuestionObject(period)
    : flat;
  if (!scope) return undefined;
  const hasDays = scope.days !== undefined;
  const hasWindow = scope.window !== undefined;
  if (hasDays && hasWindow) return undefined;
  if (hasDays) {
    const days = Math.floor(Number(scope.days));
    return Number.isSafeInteger(days) && days > 0 ? recent(days) : undefined;
  }
  if (!hasWindow) return scope === flat ? 'all' : undefined;
  const window = asQuestionObject(scope.window);
  const from = boundary(window?.fromInclusive, 'from', window?.timeZone);
  const to = boundary(window?.toExclusive, 'to', window?.timeZone);
  return from < to ? { from, to } : undefined;
}

function requestedTopics(value: unknown) {
  if (value === undefined) return [...HEALTH_CONTEXT_TOPICS];
  return (Array.isArray(value) ? value : [value]).filter(
    (topic): topic is HealthContextTopic =>
      HEALTH_CONTEXT_TOPICS.includes(topic as HealthContextTopic),
  );
}

/** Lets the shared runtime ask once more for a refused health read.
 *
 * The corrected read may not cover a longer period or more record types than
 * the refused one. `unnamedScopeDays` applies only to the At a Glance button,
 * whose own request names neither: a part that cannot be recognized is then
 * limited to that app-owned recent period. Without it, such a read ends. */
export function withVisitPeriodCorrection(
  tool: EvidenceSearchTool | undefined,
  unnamedScopeDays?: number,
): EvidenceSearchTool | undefined {
  if (!tool) return undefined;
  return {
    ...tool,
    nativeArgumentCorrection(rejected) {
      const input = asQuestionObject(rejected);
      if (!input) return undefined;
      const named = requestedTopics(input.topics);
      const period =
        requestedPeriod(input) ??
        (unnamedScopeDays === undefined ? undefined : recent(unnamedScopeDays));
      if (!period || (!named.length && unnamedScopeDays === undefined))
        return undefined;
      const topics: readonly string[] = named.length
        ? named
        : HEALTH_CONTEXT_TOPICS;
      const accept = (parsed: JsonObject) => {
        const next = requestedPeriod(parsed);
        return (
          Array.isArray(parsed.topics) &&
          parsed.topics.every(topic => topics.includes(topic as string)) &&
          (parsed.numeric === undefined ||
            stableJson(parsed.numeric) === stableJson(input.numeric ?? null)) &&
          next !== undefined &&
          (period === 'all' ||
            (next !== 'all' &&
              next.from >= period.from &&
              next.to <= period.to))
        );
      };
      const range =
        period === 'all'
          ? ''
          : ` Stay within ${new Date(period.from).toISOString()} and ${new Date(period.to).toISOString()}.`;
      return Object.assign(accept, {
        guidance: `Use only these topics: ${topics.join(', ')}.${range}`,
      });
    },
  };
}

/** A refused query has no period or record type of its own: both belong to the
 * tool, and the runtime accepts only the same tool again. */
export function correctableVisitQuery(sourceKind: string) {
  return {
    ...localQueryDefinition(sourceKind),
    nativeArgumentCorrection: () => () => true,
  };
}
