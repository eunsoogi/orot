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

test('does not invent a timestamp for invalid or missing legacy data', () => {
  expect(
    conversationMessageTimestamp('invalid', 0, 'en-US', 'UTC'),
  ).toBeUndefined();
});
