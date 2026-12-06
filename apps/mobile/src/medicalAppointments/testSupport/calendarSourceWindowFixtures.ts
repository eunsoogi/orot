/**
 * Synthetic calendar fixtures for classification over a schedule window that
 * starts at local midnight. The clock is fixed at noon so two events already
 * started today; the default upcoming read (from "now") omits them. Titles,
 * identifiers and model answers are invented and contain no personal data.
 */
import type { CalendarAccessState, CalendarEvent } from '../../calendar/types';
import { key } from './incrementalCalendarFixtures';

export const EVENT_COUNT = 92;
export const BATCH_SIZE = 8;
export const DAY_MS = 86_400_000;
// Synthetic clock: the run starts at noon; two events happened this morning.
export const localMidnight = Date.parse('2035-06-01T00:00:00.000Z');
export const now = localMidnight + 12 * 3_600_000;
export const scheduleWindow = {
  fromInclusive: new Date(localMidnight).toISOString(),
  toExclusive: new Date(localMidnight + 367 * DAY_MS).toISOString(),
};

export function syntheticEvent(index: number, revision = index): CalendarEvent {
  // Events 0 and 1 start before "now" on the same local day.
  const start =
    index < 2
      ? localMidnight + (8 + index * 2) * 3_600_000
      : localMidnight + index * DAY_MS + 9 * 3_600_000;
  return {
    calendarEventIdentifier: `synthetic-event-${index}`,
    effectiveAt: new Date(start).toISOString(),
    endsAt: new Date(start + 3_600_000).toISOString(),
    calendarEventSnapshot: {
      title:
        index % 4 === 0
          ? `Synthetic clinic visit ${index}.${revision}`
          : `Synthetic team meeting ${index}.${revision}`,
      timeZoneIdentifier: 'UTC',
      isAllDay: false,
      occurrenceDate: null,
      isDetached: false,
      recurrenceRules: [],
    },
    classificationWitness: {
      occurrence: key(index + 1),
      revision: key(revision + 1),
    },
  };
}

/** Stub EventKit bridge that applies both native query windows faithfully. */
export function syntheticCalendar(initial: CalendarEvent[]) {
  let events = initial;
  const within = (from: number, to: number) =>
    events.filter(event => {
      const start = Date.parse(event.effectiveAt);
      return start >= from && start < to;
    });
  const read = (from: number, to: number) => ({
    // Typed as any access state so tests can model a revoked re-read.
    access: 'fullAccess' as CalendarAccessState,
    events: within(from, to),
    query: {
      fromInclusive: new Date(from).toISOString(),
      toExclusive: new Date(to).toISOString(),
      horizonYears: 1 as const,
      resultLimit: null,
      complete: true,
      omittedEventCount: 0,
    },
  });
  return {
    replace(next: CalendarEvent[]) {
      events = next;
    },
    bridge: {
      requestAccessAndListUpcomingEvents: jest.fn(),
      addEventStoreListener: jest.fn(() => ({ remove: jest.fn() })),
      findEvent: jest.fn(async (identifier: string) => ({
        access: 'fullAccess' as const,
        event:
          events.find(event => event.calendarEventIdentifier === identifier) ??
          null,
      })),
      // Native default: from the current instant for one year.
      listUpcomingEvents: jest.fn(async () => read(now, now + 365 * DAY_MS)),
      // Native schedule read: the caller's exact window.
      listScheduleUpcomingEvents: jest.fn(async (from: string, to: string) =>
        read(Date.parse(from), Date.parse(to)),
      ),
    },
  };
}

export type Post = (body: string) => Promise<string>;
export const answerAll: Post = async body => {
  const request = JSON.parse(body) as {
    model: string;
    input: string;
    questions: { name: string }[];
  };
  const candidates = (
    JSON.parse(request.input) as {
      candidates: { candidateId: string; event: { title: string } }[];
    }
  ).candidates;
  return JSON.stringify({
    model: request.model,
    answers: request.questions.map(question => ({
      type: 'choice',
      name: question.name,
      choice: candidates
        .find(candidate => candidate.candidateId === question.name)!
        .event.title.includes('clinic')
        ? 'medical_low'
        : 'non_medical_low',
    })),
  });
};
