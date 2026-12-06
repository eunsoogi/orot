/**
 * Calendar reclassification with the Decisions calendar model over a
 * schedule-window snapshot. The screen reads events from local midnight, so
 * events from earlier today are part of the batch. The freshness proof must
 * re-read that same window; otherwise every run is rejected before a model
 * call and reports 0 classified events.
 *
 * All events and model answers are synthetic. The native transport is a stub;
 * no network request or real calendar is involved.
 */
import { NativeModules } from 'react-native';
import {
  createAppointmentRepository,
  createRecordRepository,
  runMigrations,
} from '@orot/storage';
import type { CalendarClassificationCache } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { createCalendarDecisionsOption } from '../../calendarModelSettings/decisionsProvider';
import type { CalendarEvent } from '../../calendar/types';
import { input } from '../classificationWorkflowTestFixtures';
import { classificationFailureMessage } from '../classificationFailure';
import { classifyCalendarEventsIncrementally } from '../incrementalCalendarClassification';
import { key } from '../testSupport/incrementalCalendarFixtures';

jest.mock('../../voiceSettings/voiceSettingsStore', () => ({
  voiceSettingsStore: {
    classificationCredentials: jest.fn(async () => 'synthetic-key'),
    accountStatus: jest.fn(async () => ({ connected: true, revision: 7 })),
    accountRevisionMatches: jest.fn(() => true),
    subscribe: jest.fn(() => jest.fn()),
  },
}));

const EVENT_COUNT = 92;
const BATCH_SIZE = 8;
const DAY_MS = 86_400_000;
// Synthetic clock: the run starts at noon; two events happened this morning.
const localMidnight = Date.parse('2035-06-01T00:00:00.000Z');
const now = localMidnight + 12 * 3_600_000;
const scheduleWindow = {
  fromInclusive: new Date(localMidnight).toISOString(),
  toExclusive: new Date(localMidnight + 367 * DAY_MS).toISOString(),
};

function syntheticEvent(index: number, revision = index): CalendarEvent {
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
function syntheticCalendar(initial: CalendarEvent[]) {
  let events = initial;
  const within = (from: number, to: number) =>
    events.filter(event => {
      const start = Date.parse(event.effectiveAt);
      return start >= from && start < to;
    });
  const read = (from: number, to: number) => ({
    access: 'fullAccess' as const,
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

type Post = (body: string) => Promise<string>;
const post = jest.fn<Promise<string>, Parameters<Post>>();
const answerAll: Post = async body => {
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

let lane: ReturnType<typeof openSqliteTestDatabase>;
let cache: CalendarClassificationCache;

beforeEach(async () => {
  jest.clearAllMocks();
  post.mockImplementation(answerAll);
  NativeModules.CalendarDecisionsTransport = { post, cancel: jest.fn() };
  lane = openSqliteTestDatabase(':memory:');
  await runMigrations(lane.database);
  cache = createAppointmentRepository(
    createRecordRepository(lane.database),
    lane.database,
  ).classificationCache!;
});
afterEach(() => lane.close());

function run(calendar: ReturnType<typeof syntheticCalendar>) {
  const events = calendar.bridge.listScheduleUpcomingEvents(
    scheduleWindow.fromInclusive,
    scheduleWindow.toExclusive,
  );
  return events.then(source => {
    // The selected calendar model: OpenAI API - Decisions - GPT-6 Luna.
    const option = createCalendarDecisionsOption('gpt-6-luna', 7);
    return classifyCalendarEventsIncrementally(
      {
        ...input(source.events, {
          bridge: calendar.bridge,
          provider: option.provider,
          modelId: option.modelId,
          recipient: 'OpenAI API',
        }),
        sourceWindow: source.query,
      },
      cache,
    );
  });
}

async function cachedRows(events: readonly CalendarEvent[]) {
  return (
    await cache.read(
      events.map(event => event.classificationWitness!.occurrence),
      new AbortController().signal,
    )
  ).rows;
}

const classified = (result: Awaited<ReturnType<typeof run>>) =>
  result.candidates.filter(candidate => candidate.status === 'classified');

const allEvents = () =>
  Array.from({ length: EVENT_COUNT }, (_, index) => syntheticEvent(index));

test('classifies all 92 schedule-window events, including ones earlier today', async () => {
  const events = allEvents();
  const result = await run(syntheticCalendar(events));

  expect(result.status).toBe('complete');
  expect(result.failure).toBeUndefined();
  expect(classified(result)).toHaveLength(EVENT_COUNT);
  expect(post).toHaveBeenCalledTimes(Math.ceil(EVENT_COUNT / BATCH_SIZE));
  expect(result.candidates[0]).toMatchObject({
    status: 'classified',
    classification: 'medical',
  });
  expect(await cachedRows(events)).toHaveLength(EVENT_COUNT);
});

test('a later batch failure keeps finished batches and reports the failed batch', async () => {
  const events = allEvents();
  const calendar = syntheticCalendar(events);
  post
    .mockImplementationOnce(answerAll)
    .mockImplementationOnce(answerAll)
    .mockRejectedValueOnce(new Error('synthetic transport failure'));

  const partial = await run(calendar);

  expect(partial).toMatchObject({
    status: 'partial',
    completedBatches: 2,
    failure: { batchNumber: 3, providerErrorCode: 'provider_unavailable' },
  });
  expect(classified(partial)).toHaveLength(2 * BATCH_SIZE);
  expect(classificationFailureMessage(partial.failure)).toContain('3번째 묶음');
  expect(post).toHaveBeenCalledTimes(3);

  // The same run can be retried and then classifies every event.
  const retried = await run(calendar);
  expect(retried.status).toBe('complete');
  expect(classified(retried)).toHaveLength(EVENT_COUNT);
});

test('a full failure reports the first batch and can be retried', async () => {
  const events = allEvents();
  const calendar = syntheticCalendar(events);
  post.mockRejectedValue(new Error('synthetic transport failure'));

  const failed = await run(calendar);

  expect(failed).toMatchObject({
    status: 'unavailable',
    completedBatches: 0,
    failure: { batchNumber: 1, providerErrorCode: 'provider_unavailable' },
  });
  expect(classified(failed)).toHaveLength(0);
  expect(classificationFailureMessage(failed.failure)).toContain('1번째 묶음');
  expect(await cachedRows(events)).toHaveLength(0);

  post.mockImplementation(answerAll);
  const retried = await run(calendar);
  expect(retried.status).toBe('complete');
  expect(classified(retried)).toHaveLength(EVENT_COUNT);
});

test('reclassification reuses verdicts and a failed rerun never removes or overwrites them', async () => {
  const events = allEvents();
  const calendar = syntheticCalendar(events);
  expect((await run(calendar)).status).toBe('complete');
  const original = await cachedRows(events);
  expect(original).toHaveLength(EVENT_COUNT);

  // Unchanged rerun: every verdict is reused without a model call.
  post.mockClear();
  const unchanged = await run(calendar);
  expect(unchanged.status).toBe('complete');
  expect(
    unchanged.candidates.filter(candidate => candidate.reusedClassification),
  ).toHaveLength(EVENT_COUNT);
  expect(post).not.toHaveBeenCalled();

  // Eight edited events need a new verdict, but the provider fails.
  const edited = events.map((event, index) =>
    index >= 10 && index < 18 ? syntheticEvent(index, index + 1000) : event,
  );
  calendar.replace(edited);
  post.mockClear();
  post.mockRejectedValue(new Error('synthetic transport failure'));
  const failed = await run(calendar);
  expect(failed.status).toBe('unavailable');
  expect(post).toHaveBeenCalledTimes(1);
  // Stored verdicts, including the stale ones for the edited events, are untouched.
  expect(await cachedRows(events)).toEqual(original);

  // A successful rerun classifies only the edited events.
  post.mockClear();
  post.mockImplementation(answerAll);
  const rerun = await run(calendar);
  expect(rerun.status).toBe('complete');
  expect(classified(rerun)).toHaveLength(EVENT_COUNT);
  expect(post).toHaveBeenCalledTimes(1);
  expect(
    rerun.candidates.filter(candidate => !candidate.reusedClassification),
  ).toHaveLength(8);
  expect(await cachedRows(edited)).toHaveLength(EVENT_COUNT);
});

test('a calendar change before the first batch reports it and keeps stored verdicts', async () => {
  const events = allEvents();
  const calendar = syntheticCalendar(events);
  expect((await run(calendar)).status).toBe('complete');
  const original = await cachedRows(events);

  // The live calendar loses an event between the screen read and the proof.
  const read = calendar.bridge.listScheduleUpcomingEvents;
  const source = await read(
    scheduleWindow.fromInclusive,
    scheduleWindow.toExclusive,
  );
  calendar.bridge.listScheduleUpcomingEvents = jest.fn(async (from, to) => {
    const live = await read(from, to);
    return { ...live, events: live.events.slice(1) };
  });
  post.mockClear();
  const option = createCalendarDecisionsOption('gpt-6-luna', 7);
  const result = await classifyCalendarEventsIncrementally(
    {
      ...input(source.events, {
        bridge: calendar.bridge,
        provider: option.provider,
        modelId: option.modelId,
      }),
      sourceWindow: source.query,
    },
    cache,
  );

  expect(result).toMatchObject({
    status: 'unavailable',
    failure: { status: 'stale_evidence', batchNumber: 0 },
  });
  expect(classificationFailureMessage(result.failure)).toBe(
    '일정이나 권한이 바뀌었습니다. 다시 불러온 뒤 확인해 주세요.',
  );
  expect(post).not.toHaveBeenCalled();
  expect(await cachedRows(events)).toEqual(original);
});
