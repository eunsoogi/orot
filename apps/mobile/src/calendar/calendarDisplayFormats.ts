import { dateDisplayFormatter } from '../i18n/dateDisplay';
import { nativeCalendarDisplayLanguage } from './calendarNativeModule';
import { supportedDateLocales } from '../i18n/civilTime';

const fallback = 'ko-KR';
const civil = { calendar: 'gregory', timeZone: 'UTC' } as const;
let lastLanguage: unknown;
let lastFormats: ReturnType<typeof formatters> | undefined;

function displayLocale(language: unknown) {
  if (typeof language !== 'string' || language.length > 128) return fallback;
  try {
    return supportedDateLocales(language)[0] ?? fallback;
  } catch {
    return fallback;
  }
}

function formatters(locale: string) {
  const month = { ...civil, month: 'long', year: 'numeric' } as const;
  return {
    month: dateDisplayFormatter(locale, month),
    date: dateDisplayFormatter(locale, { ...month, day: 'numeric' }),
    weekday: dateDisplayFormatter(locale, { ...civil, weekday: 'short' }),
  };
}

/** iOS exports the same preferred language used by the native scrolling weeks.
 * Region and time zone must not independently change the civil Calendar labels. */
export function calendarDisplayFormats() {
  const language = nativeCalendarDisplayLanguage();
  if (!lastFormats || lastLanguage !== language) {
    lastFormats = formatters(displayLocale(language));
    lastLanguage = language;
  }
  return lastFormats;
}
