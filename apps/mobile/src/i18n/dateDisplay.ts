/** Intl instances capture implicit locale/zone at construction. Only cache pinned pairs. */
const explicitFormatters = new Map<string, Intl.DateTimeFormat>();
const maxExplicitFormatters = 64;

export function dateDisplayFormatter(
  locale: string | undefined,
  options?: Intl.DateTimeFormatOptions,
): Intl.DateTimeFormat {
  if (locale === undefined || options?.timeZone === undefined)
    return new Intl.DateTimeFormat(locale, options);
  const key = JSON.stringify([locale, options]);
  const cached = explicitFormatters.get(key);
  if (cached) return cached;
  const formatter = new Intl.DateTimeFormat(locale, options);
  if (explicitFormatters.size >= maxExplicitFormatters) {
    const oldest = explicitFormatters.keys().next().value;
    if (oldest !== undefined) explicitFormatters.delete(oldest);
  }
  explicitFormatters.set(key, formatter);
  return formatter;
}

/** Preserve Date's date-only defaults and invalid-date behavior, distinct from Intl defaults. */
export function formatLocaleDate(
  value: Date,
  locale?: string,
  options?: Intl.DateTimeFormatOptions,
): string {
  return value.toLocaleDateString(locale, options);
}

/** Preserve Date's time-only defaults, which differ from the formatter constructor. */
export function formatLocaleTime(
  value: Date,
  locale?: string,
  options?: Intl.DateTimeFormatOptions,
): string {
  return value.toLocaleTimeString(locale, options);
}

/** Preserve Date's combined defaults, including seconds and the runtime's implicit locale. */
export function formatLocaleDateTime(
  value: Date,
  locale?: string,
  options?: Intl.DateTimeFormatOptions,
): string {
  return value.toLocaleString(locale, options);
}
