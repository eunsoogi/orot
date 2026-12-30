/** A new time and the other words of a change, as a model writes them:
 * "2027-01-05 15:00 서울내과", or only one of the two. */
export function splitTime(text: string) {
  const [date] = /(?<!\d)\d{4}-\d{2}-\d{2}(?!\d)/u.exec(text) ?? [];
  const [time] = /(?<!\d)\d{1,2}:\d{2}(?!\d)/u.exec(text) ?? [];
  const words = text
    .replace(date ?? '', '')
    .replace(time ?? '', '')
    .replace(/^[\sT,]+|[\s,]+$/gu, '');
  return { date, time: time?.padStart(5, '0'), words };
}

const native = '한 두 세 네 다섯 여섯 일곱 여덟 아홉 열 열한 열두'.split(' ');
// The longest first, so "열한 시" is not read as "한 시".
const count = `(\\d{1,3}|${[...native].reverse().join('|')})`;
const value = (said: string) =>
  /^\d/u.test(said) ? Number(said) : native.indexOf(said) + 1;
/** The numbers that a person says before this unit. */
const amounts = (message: string, unit: string) =>
  [...message.matchAll(new RegExp(`${count}\\s*${unit}`, 'giu'))]
    .map(match => value(match[1]!))
    .filter(Boolean);

const relativeDays: readonly (readonly [RegExp, number])[] = [
  [/오늘|\btoday\b|\btonight\b/iu, 0],
  [/내일|\btomorrow\b/iu, 1],
  [/모레/u, 2],
  [/글피/u, 3],
  [/어제|\byesterday\b/iu, -1],
  [/그저께|그제/u, -2],
];
const weekdays: readonly RegExp[] = [
  /일요일|\bsunday\b/iu,
  /월요일|\bmonday\b/iu,
  /화요일|\btuesday\b/iu,
  /수요일|\bwednesday\b/iu,
  /목요일|\bthursday\b/iu,
  /금요일|\bfriday\b/iu,
  /토요일|\bsaturday\b/iu,
];
const day = 24 * 60;
const dayNumber = (date: string) =>
  Date.parse(`${date}T00:00:00Z`) / 60_000 / day;
const minuteOf = (time: string) => {
  const [hour = 0, minute = 0] = time.split(':').map(Number);
  return hour * 60 + minute;
};

/** The app cannot let a model invent a date. Whether the person said this one:
 * its number, its weekday, "내일", or how far it moves. */
export function saysDate(
  message: string,
  next: string,
  previous: string,
  today: string,
): boolean {
  const [year, month, date] = next.split('-').map(Number);
  const moved = dayNumber(next) - dayNumber(today);
  if (
    relativeDays.some(([words, days]) => words.test(message) && days === moved)
  )
    return true;
  const weekday = new Date(`${next}T00:00:00Z`).getUTCDay();
  if (weekdays[weekday]!.test(message)) return true;
  if (
    new RegExp(
      `(?<![\\d:])0?${date}(?!\\d|\\s*(?:시|분|월|년|:|am|pm))`,
      'iu',
    ).test(message)
  ) {
    const months = amounts(message, '월').concat(
      [...message.matchAll(/(\d{1,2})\s*[/.]\s*\d{1,2}/gu)].map(match =>
        Number(match[1]),
      ),
    );
    const years = [...message.matchAll(/(\d{4})\s*년/gu)].map(match =>
      Number(match[1]),
    );
    return (
      (!months.length || months.includes(month!)) &&
      (!years.length || years.includes(year!))
    );
  }
  const steps = [
    ...amounts(message, '일(?=\\s*(?:뒤|후|전|미뤄|늦|당겨|앞))'),
    ...amounts(message, '주(?!말)').map(weeks => weeks * 7),
    ...(/일주일/u.test(message) ? [7] : []),
  ];
  const shift = Math.abs(dayNumber(next) - dayNumber(previous));
  return steps.some(days => days === Math.abs(moved) || days === shift);
}

/** The same for the time of the day. */
export function saysTime(
  message: string,
  next: string,
  previous: string,
): boolean {
  const at = minuteOf(next);
  const steps = [
    ...amounts(message, '시간').map(hours => hours * 60),
    ...amounts(message, '분(?=\\s*(?:뒤|후|전|미뤄|늦|당겨|앞|일찍))'),
  ];
  if (steps.includes(Math.abs(at - minuteOf(previous)))) return true;
  if (/정오|\bnoon\b/iu.test(message) && at === 12 * 60) return true;
  if (/자정|\bmidnight\b/iu.test(message) && at === 0) return true;
  const hour = Math.floor(at / 60);
  const hours = [
    ...amounts(message, '시(?!간)'),
    ...amounts(message, '(?::\\d{2}|am\\b|pm\\b)'),
  ];
  if (
    !hours.some(said => said % 12 === hour % 12 && (said < 13 || said === hour))
  )
    return false;
  const morning = /오전|새벽|아침|\d\s*am\b/iu.test(message);
  const later = /오후|저녁|\d\s*pm\b/iu.test(message);
  if (morning !== later && (later ? hour < 12 : hour >= 12)) return false;
  const minutes = [
    ...amounts(message, '분'),
    ...[...message.matchAll(/\d{1,2}:(\d{2})/gu)].map(match =>
      Number(match[1]),
    ),
    ...(/시\s*반/u.test(message) ? [30] : []),
  ];
  return minutes.length ? minutes.includes(at % 60) : at % 60 === 0;
}
