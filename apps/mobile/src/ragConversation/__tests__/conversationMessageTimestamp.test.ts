import { conversationMessageTimestamp } from '../conversationMessageTimestamp';

test('switches from time to date exactly 24 hours after the original instant', () => {
  const at = '2026-11-29T15:30:00.000Z';
  const now = Date.parse(at) + 24 * 60 * 60 * 1000;
  expect(conversationMessageTimestamp(at, now - 1, 'en-US', 'UTC')).toBe(
    '3:30 PM',
  );
  expect(conversationMessageTimestamp(at, now, 'en-US', 'UTC')).toBe(
    'Nov 29, 2026',
  );
  expect(conversationMessageTimestamp(at, now + 1, 'en-US', 'UTC')).toBe(
    'Nov 29, 2026',
  );
});

test('uses elapsed hours across local midnight and formats the original instant in the local zone', () => {
  const at = '2026-11-29T15:30:00.000Z';
  expect(
    conversationMessageTimestamp(
      at,
      Date.parse('2026-11-30T16:00:00Z'),
      'en-US',
      'Asia/Seoul',
    ),
  ).toBe('Nov 30, 2026');
  expect(
    conversationMessageTimestamp(
      at,
      Date.parse('2026-11-29T16:00:00Z'),
      'en-US',
      'Asia/Seoul',
    ),
  ).toBe('12:30 AM');
  expect(
    conversationMessageTimestamp(
      at,
      Date.parse('2026-11-29T16:00:00Z'),
      'en-US',
      'America/Los_Angeles',
    ),
  ).toBe('7:30 AM');
});

test('uses elapsed time when the autumn clock change repeats a local date', () => {
  // Los Angeles repeats an hour on November 1, so the same local date can
  // contain messages on opposite sides of the elapsed 24-hour boundary.
  const now = Date.parse('2026-11-02T07:45:00Z');
  expect(
    conversationMessageTimestamp(
      '2026-11-01T07:30:00Z',
      now,
      'en-US',
      'America/Los_Angeles',
    ),
  ).toBe('Nov 1, 2026');
  expect(
    conversationMessageTimestamp(
      '2026-11-01T08:30:00Z',
      now,
      'en-US',
      'America/Los_Angeles',
    ),
  ).toBe('1:30 AM');
});

test('does not invent a timestamp for invalid or missing legacy data', () => {
  expect(
    conversationMessageTimestamp('invalid', 0, 'en-US', 'UTC'),
  ).toBeUndefined();
});

test('the native fixture clocks only the selected turn and leaves the app wall clock alone', () => {
  jest.isolateModules(() => {
    const { conversationRetentionTimestampClock } = jest.requireActual<
      typeof import('../../../e2e/conversationRetentionTimestampClock')
    >('../../../e2e/conversationRetentionTimestampClock');
    const { captureMessageInstant, conversationMessageTimestampNow } =
      jest.requireActual<typeof import('../conversationMessageTimestamp')>(
        '../conversationMessageTimestamp',
      );
    jest.useFakeTimers().setSystemTime(new Date('2026-12-01T00:00:00Z'));
    try {
      const systemDate = Date;
      const actual = new Date().toISOString();
      const question = 'Synthetic retention question';
      const clock = conversationRetentionTimestampClock('send')!;
      expect(Date).toBe(systemDate);
      expect(Date.now()).toBe(Date.parse(actual));
      expect(captureMessageInstant('submission', 'Another flow')).toBe(actual);
      const submitted = captureMessageInstant('submission', question);
      expect(submitted).toBe(new Date(2035, 0, 2, 23, 59).toISOString());
      expect(captureMessageInstant('submission', question)).toBe(actual);
      expect(captureMessageInstant('receipt', submitted)).toBe(submitted);
      clock.complete();
      expect(captureMessageInstant('answer', actual)).toBe(actual);
      const answer = captureMessageInstant('answer', submitted);
      expect(answer).toBe(new Date(2035, 0, 3, 0, 1).toISOString());
      expect(captureMessageInstant('answer', submitted)).toBe(actual);
      const day = 24 * 60 * 60 * 1000;
      clock.ageSubmission();
      expect(conversationMessageTimestampNow(submitted, Date.now())).toBe(
        Date.parse(submitted) + day,
      );
      conversationRetentionTimestampClock('restore');
      expect(conversationMessageTimestampNow(answer, Date.now())).toBe(
        Date.parse(answer) + day,
      );
      expect(conversationMessageTimestampNow(actual, Date.now())).toBe(
        Date.now(),
      );
      expect(captureMessageInstant('submission', question)).toBe(actual);
    } finally {
      jest.useRealTimers();
    }
  });
});
