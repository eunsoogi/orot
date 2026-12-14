import {
  calendarDateKeyFromFormattedParts,
  dateKeyAtStoredOffset,
  deviceLocalDateKey,
  isoCalendarDateKeyFromParts,
  normalizedCalendarDateKey,
} from '../src/localDate';

test('uses the local civil day without imposing an elapsed 24-hour interval', () => {
  expect(deviceLocalDateKey(new Date(2024, 1, 29, 23, 59))).toBe('2024-02-29');
  expect(deviceLocalDateKey(new Date(2024, 2, 1, 0, 0))).toBe('2024-03-01');
  expect(deviceLocalDateKey(new Date(2024, 2, 10, 0, 1))).toBe('2024-03-10');
  expect(deviceLocalDateKey(new Date(2024, 10, 3, 23, 59))).toBe('2024-11-03');
});

test('uses the stored offset around leap-day midnight, never the device offset', () => {
  expect(dateKeyAtStoredOffset('2024-02-29T14:59:59.999Z', 540)).toBe('2024-02-29');
  expect(dateKeyAtStoredOffset('2024-02-29T15:00:00.000Z', 540)).toBe('2024-03-01');
  expect(dateKeyAtStoredOffset('2024-03-01T02:45:00.000Z', -480)).toBe('2024-02-29');
});

test('keeps normalized explicit parts independent of either timestamp zone', () => {
  const local = new Date(2024, 2, 1, 0, 0);
  expect(deviceLocalDateKey(local)).toBe('2024-03-01');
  expect(dateKeyAtStoredOffset(local.toISOString(), -720)).toBe(
    new Date(Date.parse(local.toISOString()) - 720 * 60_000).toISOString().slice(0, 10),
  );
  expect(normalizedCalendarDateKey(2024, 1, 29)).toBe('2024-02-29');
  expect(normalizedCalendarDateKey(2024, 1, 30)).toBe('2024-03-01');
  expect(normalizedCalendarDateKey(2024, -1, 1)).toBe('2023-12-01');
  expect(normalizedCalendarDateKey(99, 0, 1)).toBe('1999-01-01');
});

test('preserves each existing historical spelling and failure contract', () => {
  const ancient = new Date(0);
  ancient.setFullYear(7, 0, 2);
  expect(deviceLocalDateKey(ancient)).toBe('7-01-02');
  expect(deviceLocalDateKey(ancient, { padYear: true })).toBe('0007-01-02');
  expect(calendarDateKeyFromFormattedParts('7', '01', '02')).toBe('0007-01-02');
  expect(isoCalendarDateKeyFromParts(-1, '01', '02')).toBe('-000001-01-02');
  expect(isoCalendarDateKeyFromParts(10000, '01', '02')).toBe('+010000-01-02');
  expect(deviceLocalDateKey(new Date(NaN))).toBe('NaN-NaN-NaN');
  expect(() => dateKeyAtStoredOffset('bad timestamp', 0)).toThrow(RangeError);
});
