import type { EvidenceBatch, EvidenceItem } from '@orot/agent-runtime';
import { calendarSnapshotsEqual } from '../calendar/calendarSnapshot';
import type { CalendarBridge, CalendarEvent } from '../calendar/types';
import type {
  CalendarQueryCoverage,
  CalendarAccessState,
} from '../calendar/types';

// Null denotes no row cap; the explicit one-year time window still applies.
export const CALENDAR_QUERY_EVENT_LIMIT = null;
export const CALENDAR_QUERY_HORIZON_YEARS = 1;
export const MAX_CLASSIFICATION_EVIDENCE_ITEMS = 8;

export interface CalendarEvidenceBatch {
  readonly events: readonly CalendarEvent[];
  readonly evidence: EvidenceBatch;
  readonly batchIndex: number;
  readonly batchCount: number;
}

export interface CalendarCandidateSet {
  readonly access: CalendarAccessState;
  readonly events: readonly CalendarEvent[];
  readonly resultLimit: typeof CALENDAR_QUERY_EVENT_LIMIT;
  readonly horizonYears: typeof CALENDAR_QUERY_HORIZON_YEARS;
  readonly complete: boolean;
  readonly query: CalendarQueryCoverage | null;
}

/** Preserves native coverage without inventing completeness for older or synthetic adapters. */
export async function readUpcomingCalendarCandidates(
  bridge: CalendarBridge,
): Promise<CalendarCandidateSet> {
  const result = await bridge.requestAccessAndListUpcomingEvents();
  return {
    access: result.access,
    events: result.access === 'fullAccess' ? result.events : [],
    resultLimit: CALENDAR_QUERY_EVENT_LIMIT,
    horizonYears: CALENDAR_QUERY_HORIZON_YEARS,
    complete: result.access === 'fullAccess' && result.query?.complete === true,
    query: result.query ?? null,
  };
}

/**
 * The query has no row cap within the next year. Model batches remain small;
 * batch coverage describes only these items, not the entire Calendar history.
 */
export function createCalendarEvidenceBatch(
  events: readonly CalendarEvent[],
  startIndex: number,
  batchIndex: number,
  batchCount: number,
): CalendarEvidenceBatch {
  if (
    events.length > MAX_CLASSIFICATION_EVIDENCE_ITEMS ||
    !Number.isInteger(batchIndex) ||
    batchIndex < 0 ||
    !Number.isInteger(batchCount) ||
    batchCount < 1 ||
    batchIndex >= batchCount
  ) {
    throw new RangeError('Calendar evidence must fit one valid runtime batch.');
  }
  const indexed = events.map((event, index) => ({
    event,
    item: makeEvidenceItem(event, startIndex + index),
  }));
  const ids = indexed.length > 0 ? ['ios-calendar'] : [];
  const limit = Math.max(1, indexed.length);
  const items = indexed.map(({ item }) => item);
  const evidence: EvidenceBatch = {
    items,
    conflicts: [],
    coverage: [
      {
        sourceKind: 'personal_record',
        searchedSourceIds: ids,
        gaps: [],
        truncated: false,
        resultLimit: limit,
        returnedCount: items.length,
      },
    ],
  };
  return { events, evidence, batchIndex, batchCount };
}

export function calendarEventsMatch(
  left: CalendarEvent,
  right: CalendarEvent,
): boolean {
  const leftSnapshot = left.calendarEventSnapshot;
  const rightSnapshot = right.calendarEventSnapshot;
  const sameFloatingCivilTime =
    leftSnapshot.timeZoneIdentifier === null &&
    rightSnapshot.timeZoneIdentifier === null &&
    typeof leftSnapshot.floatingStartAt === 'string' &&
    typeof leftSnapshot.floatingEndAt === 'string' &&
    leftSnapshot.floatingStartAt === rightSnapshot.floatingStartAt &&
    leftSnapshot.floatingEndAt === rightSnapshot.floatingEndAt;
  return (
    left.calendarEventIdentifier === right.calendarEventIdentifier &&
    (!left.classificationWitness ||
      (left.classificationWitness.occurrence ===
        right.classificationWitness?.occurrence &&
        left.classificationWitness.revision ===
          right.classificationWitness?.revision)) &&
    (sameFloatingCivilTime ||
      (left.effectiveAt === right.effectiveAt &&
        left.endsAt === right.endsAt)) &&
    calendarSnapshotsEqual(leftSnapshot, rightSnapshot)
  );
}

function makeEvidenceItem(event: CalendarEvent, index: number): EvidenceItem {
  const evidenceId = `calendar-candidate-${index + 1}`;
  const snapshot = event.calendarEventSnapshot;
  // Only title and appointment time enter the model payload; identifiers remain local references.
  const content = JSON.stringify({
    candidateId: evidenceId,
    title: snapshot.title,
    startsAt: event.effectiveAt,
    endsAt: event.endsAt,
    isAllDay: snapshot.isAllDay,
    timeZone: snapshot.timeZoneIdentifier,
  });
  return {
    sourceKind: 'personal_record',
    sourceId: 'ios-calendar',
    sourceRevision: 'eventkit-live-snapshot-v1',
    evidenceId,
    evidenceRevision: 'candidate-snapshot-v1',
    locator: {
      kind: 'calendar_occurrence',
      candidateId: evidenceId,
    },
    effectiveTime: event.effectiveAt,
    reviewState: 'unknown',
    content,
  };
}
