/**
 * The only constructors of `Intl.DateTimeFormat` for civil-time calculations: zone lookup,
 * DST round trips, day boundaries and offset checks. Arguments pass through unchanged and
 * nothing is cached, so each caller keeps its locale, zone, caching and error handling.
 * Text shown to people uses `formatDate`, `formatTime`, `formatDateTime` or `dateDisplay`.
 */
export function civilTimeFormatter(
  locale: string | undefined,
  options: Intl.DateTimeFormatOptions,
): Intl.DateTimeFormat {
  return new Intl.DateTimeFormat(locale, options);
}

/** The device's current IANA zone. Read on every call because the person can travel. */
export function deviceTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

/** The locales the date formatter supports. An invalid tag still throws to the caller. */
export function supportedDateLocales(locale: string): string[] {
  return Intl.DateTimeFormat.supportedLocalesOf(locale);
}
