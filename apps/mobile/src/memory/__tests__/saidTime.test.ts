import { saysDate, saysTime, splitTime } from '../saidTime';

// A Thursday.
const today = '2026-12-31';
const visit = '2027-01-05';

test.each([
  ['2027-01-05 15:00 서울내과', '2027-01-05', '15:00', '서울내과'],
  ['2027-01-05T09:30', '2027-01-05', '09:30', ''],
  ['9:30', undefined, '09:30', ''],
  ['서울내과', undefined, undefined, '서울내과'],
])('%s is a time and other words', (text, date, time, words) => {
  expect(splitTime(text)).toEqual({ date, time, words });
});

test.each([
  ['예약을 내일로 옮겨 줘', '2027-01-01', true],
  ['예약을 내일로 옮겨 줘', '2027-01-02', false],
  ['1월 7일로 바꿔 줘', '2027-01-07', true],
  ['1월 7일로 바꿔 줘', '2027-02-07', false],
  ['1월 17일로 바꿔 줘', '2027-01-07', false],
  ['7시로 바꿔 줘', '2027-01-07', false],
  ['금요일로 바꿔 줘', '2027-01-08', true],
  ['금요일로 바꿔 줘', '2027-01-09', false],
  // The visit is on a Tuesday, in the week after this one.
  ['다음 주 화요일로 바꿔 줘', '2027-01-05', true],
  ['다음 주 화요일로 바꿔 줘', '2027-02-02', false],
  ['다음 주 금요일로 바꿔 줘', '2027-01-15', false],
  ['다다음 주 금요일로 바꿔 줘', '2027-01-15', true],
  ['3주 뒤 금요일로 바꿔 줘', '2027-01-22', true],
  ['금요일로 바꿔 줘', '2027-02-05', false],
  ['7일로 바꿔 줘', '2027-01-07', true],
  ['7일로 바꿔 줘', '2027-06-07', false],
  ['일주일 미뤄 줘', '2027-01-12', true],
  ['3일 미뤄 줘', '2027-01-08', true],
  ['move it to tomorrow', '2027-01-01', true],
])('%s gives the date %s: %s', (message, next, said) => {
  expect(saysDate(message, next, visit, today)).toBe(said);
});

test.each([
  ['오후 3시로 바꿔 줘', '15:00', true],
  ['오후 3시로 바꿔 줘', '03:00', false],
  ['3시로 바꿔 줘', '15:00', true],
  ['세 시 반으로 바꿔 줘', '15:30', true],
  ['3시 반으로 바꿔 줘', '15:00', false],
  ['열한 시로 바꿔 줘', '11:00', true],
  ['열한 시로 바꿔 줘', '13:00', false],
  ['15:20으로 바꿔 줘', '15:20', true],
  ['오전 말고 오후 2시 10분으로 바꿔 줘', '14:10', true],
  ['정오로 바꿔 줘', '12:00', true],
  ['한 시간 미뤄 줘', '11:00', true],
  ['한 시간 미뤄 줘', '12:00', false],
  ['30분 늦춰 줘', '10:30', true],
  ['change it to 3 pm', '15:00', true],
])('%s gives the time %s: %s', (message, next, said) => {
  expect(saysTime(message, next, '10:00')).toBe(said);
});
