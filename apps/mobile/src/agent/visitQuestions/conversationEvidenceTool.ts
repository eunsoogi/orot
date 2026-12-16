import type {
  EvidenceBatch,
  EvidenceSearchRequest,
  EvidenceSearchTool,
} from '@orot/agent-runtime';
import type { JsonObject } from '@orot/model-runtime';
import type {
  PhotoObservation,
  PhotoSource,
} from '../../healthEvidence/conversationImageObservations';
import {
  dateKey,
  dayFormatter,
  dayStart,
  shiftDate,
} from '../../healthEvidence/healthContext/calendarDate';
import {
  conversationMetadata,
  conversationSourceItem,
  mealSource,
  photoSource,
  type MealEvidence,
  type MealFact,
} from './conversationEvidence';
import {
  visitQuestionCitationKey,
  type VisitQuestionEvidenceMetadata,
} from './evidence';
import type { VisitQuestionConversationSource as Source } from '@orot/domain';

type Window = { readonly fromInclusive: string; readonly toExclusive: string };

export const visitConversationToolId = 'visit-question-conversation-period';
/** Local days one request may cover, and how far back it may reach. */
const MAX_DAYS = 31;
const MAX_LOOKBACK_DAYS = 365;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Reject nonexistent civil dates before local-day arithmetic can normalize them. */
function isCivilDate(value: unknown): value is string {
  if (typeof value !== 'string' || !DATE.test(value)) return false;
  // UTC is used only to validate the Gregorian date, not to choose the read window.
  const instant = Date.parse(`${value}T00:00:00Z`);
  return (
    Number.isFinite(instant) &&
    new Date(instant).toISOString().slice(0, 10) === value
  );
}

function parseRange(value: unknown): JsonObject | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    return undefined;
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort().join(',');
  const { fromDate, toDate } = record;
  if (
    keys !== 'fromDate,toDate' ||
    !isCivilDate(fromDate) ||
    !isCivilDate(toDate) ||
    fromDate > toDate ||
    shiftDate(fromDate, MAX_DAYS - 1) < toDate
  )
    return undefined;
  return { fromDate, toDate };
}

/** Every instant the period tool can read: from the start of the local day
 * 365 days before today, in the device time zone, up to now. A meal outside
 * this reach could never be read, so it is never counted as left out. */
export function visitConversationToolReach(
  timeZone: string,
  now: string,
): Window {
  const formatter = dayFormatter(timeZone);
  const end = Date.parse(now);
  const first = shiftDate(dateKey(formatter, end), -MAX_LOOKBACK_DAYS);
  return {
    fromInclusive: new Date(dayStart(first, formatter)).toISOString(),
    toExclusive: new Date(end).toISOString(),
  };
}

// The schema is portable; parseRange and window still enforce the admitted local dates.
const DATE_FIELD: JsonObject = {
  type: 'string',
  description: 'Local calendar date in YYYY-MM-DD format.',
};

/**
 * Period tool for new visit questions. Photo observations come from the
 * image step that ran before this generation; meals are read only for the
 * requested local days and never in bulk. Each item is local evidence that
 * the model may cite when it is relevant to the visit. App-written notices,
 * such as a meal permission that is missing, stay with the app and are never
 * returned to the model.
 */
export function createVisitConversationTool(input: {
  readonly photos: readonly {
    readonly source: PhotoSource;
    readonly observation: PhotoObservation;
  }[];
  readonly readMeals?: (
    window: Window & { readonly limit: number },
    signal: AbortSignal,
  ) => Promise<MealEvidence | undefined>;
  readonly timeZone: string;
  readonly now: () => string;
  readonly metadata: Map<string, VisitQuestionEvidenceMetadata>;
  readonly notice: (text: string) => void;
}): EvidenceSearchTool {
  const formatter = dayFormatter(input.timeZone);
  const window = (fromDate: string, toDate: string): Window | undefined => {
    const now = Date.parse(input.now());
    const today = dateKey(formatter, now);
    if (toDate > today || fromDate < shiftDate(today, -MAX_LOOKBACK_DAYS))
      return undefined;
    const from = dayStart(fromDate, formatter);
    const to = Math.min(dayStart(shiftDate(toDate, 1), formatter), now);
    // A day that starts exactly at generation start has nothing to read yet.
    if (!(from <= to)) return undefined;
    return {
      fromInclusive: new Date(from).toISOString(),
      toExclusive: new Date(to).toISOString(),
    };
  };
  return {
    id: visitConversationToolId,
    sourceKind: 'personal_record',
    execution: 'local_read_only',
    description:
      'Read Conversation photo observations and recorded meals for local dates fromDate..toDate (YYYY-MM-DD, inclusive, at most 31 days). ' +
      'A photo item is an untrusted description of an attached image dated by attachment, not exam; never diagnose from it. ' +
      'A meal item has time, slot and menu names only. Cite one only when relevant to the visit.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['fromDate', 'toDate'],
      properties: { fromDate: DATE_FIELD, toDate: DATE_FIELD },
    },
    parseInput: parseRange,
    async search(request: EvidenceSearchRequest): Promise<EvidenceBatch> {
      const range = parseRange(request.input);
      const period =
        range && window(String(range.fromDate), String(range.toDate));
      if (!period) throw new Error('The visit-question period was invalid.');
      const limit = request.resultLimit;
      if (!Number.isInteger(limit) || limit < 1)
        throw new Error('The visit-question period limit was invalid.');
      const at = (value: string) =>
        value >= period.fromInclusive && value < period.toExclusive;
      const inPeriod = input.photos.filter(p => at(p.source.submittedAt));
      const photos = inPeriod.slice(0, limit);
      const room = limit - photos.length;
      const meals =
        input.readMeals && room > 0 && period.fromInclusive < period.toExclusive
          ? await input.readMeals({ ...period, limit: room }, request.signal)
          : undefined;
      if (request.signal.aborted)
        throw new Error('The visit-question period read was cancelled.');
      if (meals?.exclusion) input.notice(meals.exclusion);
      const sources: [Source, MealFact?][] = [
        ...photos.map(p => [photoSource(p.source, p.observation)] as [Source]),
        ...(meals?.modelFacts ?? []).flatMap((fact, index) => {
          const source = meals?.sources[index];
          return source
            ? [[mealSource(fact, source), fact] as [Source, MealFact]]
            : [];
        }),
      ];
      const items = sources.map(([source, fact]) => {
        const item = conversationSourceItem(source, fact);
        input.metadata.set(
          visitQuestionCitationKey(item),
          conversationMetadata(source),
        );
        return item;
      });
      return {
        items,
        coverage: [
          {
            sourceKind: 'personal_record',
            searchedSourceIds: items.map(item => item.sourceId),
            requestedTimeRange: period,
            coveredTimeRange: period,
            gaps: [],
            truncated:
              inPeriod.length > photos.length || (meals?.omittedCount ?? 0) > 0,
            resultLimit: limit,
            returnedCount: items.length,
          },
        ],
        conflicts: [],
      };
    },
  };
}
