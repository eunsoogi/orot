/**
 * A classification run re-reads the calendar before the first model request
 * and again before it stores verdicts. Each failed re-read names its reason so
 * the screen can ask for a reload, Settings, or a retry. Model-call counts
 * come from the stubbed native transport; a reported batch 0 is not used as
 * evidence that no request was sent. All data is synthetic.
 */
import { NativeModules } from 'react-native';
import {
  createAppointmentRepository,
  createRecordRepository,
  runMigrations,
} from '@orot/storage';
import type { CalendarClassificationCache } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { createCalendarDecisionsOption } from '../../providers/calendarDecisions/calendarDecisionsAdapter';
import { input } from '../testSupport/classificationWorkflowTestFixtures';
import { classificationFailureMessage } from '../classificationFailure';
import { classifyCalendarEventsIncrementally } from '../incrementalCalendarClassification';
import {
  answerAll,
  BATCH_SIZE,
  EVENT_COUNT,
  scheduleWindow,
  syntheticCalendar,
  syntheticEvent,
  type Post,
} from '../testSupport/calendarSourceWindowFixtures';

jest.mock('../../voiceSettings/voiceSettingsStore', () => ({
  voiceSettingsStore: {
    classificationCredentials: jest.fn(async () => 'synthetic-key'),
    accountStatus: jest.fn(async () => ({ connected: true, revision: 7 })),
    accountRevisionMatches: jest.fn(() => true),
    subscribe: jest.fn(() => jest.fn()),
  },
}));

const post = jest.fn<Promise<string>, Parameters<Post>>();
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

const reasons = {
  changed:
    '분류하는 동안 캘린더 일정이 바뀌었어요. 바뀐 일정이 반영되면 다시 분류해 주세요.',
  access_lost:
    '캘린더 읽기 권한이 필요해요. 설정에서 권한을 확인하거나 직접 일정을 입력할 수 있어요.',
  read_failed:
    '캘린더 일정을 다시 확인하지 못했어요. 잠시 후 다시 분류해 주세요.',
} as const;
type Reason = keyof typeof reasons;

/** Replaces the live window read after `healthyReads` successful reads. */
function failReread(
  calendar: ReturnType<typeof syntheticCalendar>,
  reason: Reason,
  healthyReads: number,
) {
  const read = calendar.bridge.listScheduleUpcomingEvents;
  let reads = 0;
  calendar.bridge.listScheduleUpcomingEvents = jest.fn(async (from, to) => {
    const live = await read(from, to);
    if (reads++ < healthyReads) return live;
    if (reason === 'read_failed') throw new Error('synthetic native failure');
    if (reason === 'access_lost')
      return { ...live, access: 'denied' as const, events: [] };
    return { ...live, events: live.events.slice(1) };
  });
}

async function classify(calendar: ReturnType<typeof syntheticCalendar>) {
  const source = await calendar.bridge.listScheduleUpcomingEvents(
    scheduleWindow.fromInclusive,
    scheduleWindow.toExclusive,
  );
  return {
    source,
    run: (bridge = calendar.bridge) => {
      const option = createCalendarDecisionsOption('gpt-6-luna', 7);
      return classifyCalendarEventsIncrementally(
        {
          ...input(source.events, {
            bridge,
            provider: option.provider,
            modelId: option.modelId,
          }),
          sourceWindow: source.query,
        },
        cache,
      );
    },
  };
}

async function storedRows() {
  return (
    await cache.read(
      Array.from(
        { length: EVENT_COUNT },
        (_, index) => syntheticEvent(index).classificationWitness!.occurrence,
      ),
      new AbortController().signal,
    )
  ).rows;
}

test.each(Object.keys(reasons) as Reason[])(
  'a %s re-read before the first batch sends nothing and keeps stored verdicts',
  async reason => {
    const calendar = syntheticCalendar(
      Array.from({ length: EVENT_COUNT }, (_, index) => syntheticEvent(index)),
    );
    expect((await (await classify(calendar)).run()).status).toBe('complete');
    const original = await storedRows();
    // Edit eight events so a rerun would need the model.
    calendar.replace(
      Array.from({ length: EVENT_COUNT }, (_, index) =>
        syntheticEvent(index, index < BATCH_SIZE ? index + 500 : index),
      ),
    );
    const { run } = await classify(calendar);
    failReread(calendar, reason, 0);
    post.mockClear();

    const result = await run();

    expect(result).toMatchObject({
      status: 'unavailable',
      failure: { calendarCheck: reason },
    });
    expect(classificationFailureMessage(result.failure)).toBe(reasons[reason]);
    expect(post).not.toHaveBeenCalled();
    expect(await storedRows()).toEqual(original);
  },
);

test.each(Object.keys(reasons) as Reason[])(
  'a %s re-read after every batch discards the run without storing it',
  async reason => {
    const calendar = syntheticCalendar(
      Array.from({ length: EVENT_COUNT }, (_, index) => syntheticEvent(index)),
    );
    const { run } = await classify(calendar);
    // The first proof passes; the proof before storing fails.
    failReread(calendar, reason, 1);

    const result = await run();

    // Every batch reached the model, so batch 0 here does not mean zero calls.
    expect(post).toHaveBeenCalledTimes(Math.ceil(EVENT_COUNT / BATCH_SIZE));
    expect(result).toMatchObject({
      status: 'unavailable',
      completedBatches: 0,
      failure: { batchNumber: 0, calendarCheck: reason },
    });
    expect(
      result.candidates.filter(candidate => candidate.status === 'classified'),
    ).toHaveLength(0);
    expect(classificationFailureMessage(result.failure)).toBe(reasons[reason]);
    expect(await storedRows()).toHaveLength(0);
  },
);

test('a failed re-proof of reused verdicts during a rerun keeps its reason', async () => {
  const calendar = syntheticCalendar(
    Array.from({ length: EVENT_COUNT }, (_, index) => syntheticEvent(index)),
  );
  expect((await (await classify(calendar)).run()).status).toBe('complete');
  const original = await storedRows();
  calendar.replace(
    Array.from({ length: EVENT_COUNT }, (_, index) =>
      syntheticEvent(index, index < BATCH_SIZE ? index + 500 : index),
    ),
  );
  const { run } = await classify(calendar);
  // The first proof passes; the re-proof before the first request loses access.
  failReread(calendar, 'access_lost', 1);
  post.mockClear();

  const result = await run();

  expect(post).not.toHaveBeenCalled();
  expect(result.failure).toMatchObject({ calendarCheck: 'access_lost' });
  expect(classificationFailureMessage(result.failure)).toBe(
    reasons.access_lost,
  );
  expect(await storedRows()).toEqual(original);
});

test.each(Object.keys(reasons) as Reason[])(
  'a %s re-proof before the second batch of a mixed rerun holds the whole run',
  async reason => {
    const calendar = syntheticCalendar(
      Array.from({ length: EVENT_COUNT }, (_, index) => syntheticEvent(index)),
    );
    expect((await (await classify(calendar)).run()).status).toBe('complete');
    const original = await storedRows();
    // Two batches of edited events next to reused verdicts.
    calendar.replace(
      Array.from({ length: EVENT_COUNT }, (_, index) =>
        syntheticEvent(index, index < 2 * BATCH_SIZE ? index + 500 : index),
      ),
    );
    const { run } = await classify(calendar);
    // Initial proof and the re-proof before batch 1 pass; batch 2's fails.
    failReread(calendar, reason, 2);
    post.mockClear();

    const result = await run();

    expect(post).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({
      status: 'unavailable',
      failure: { calendarCheck: reason },
    });
    // Batch 1 verdicts are neither published (so not saved) nor cached.
    expect(
      result.candidates.filter(candidate => candidate.status === 'classified'),
    ).toHaveLength(0);
    expect(classificationFailureMessage(result.failure)).toBe(reasons[reason]);
    expect(await storedRows()).toEqual(original);
  },
);
