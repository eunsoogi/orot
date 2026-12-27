import { formatDateTime } from '../../i18n';
import { deviceTimeZone } from '../../i18n/civilTime';

const instant =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})$/u;

/** One moment as the app shows it. A calendar day and any other text stay. */
export function readableMoment(value: string, timeZone = deviceTimeZone()) {
  return instant.test(value) && Number.isFinite(Date.parse(value))
    ? formatDateTime(new Date(value), timeZone)
    : value;
}

export type Fields = Readonly<Record<string, unknown>>;
export const isFields = (value: unknown): value is Fields =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

/** The bounds of a period in one text, or nothing for another object. */
export function readablePeriod(
  value: unknown,
  zoneOfDevice?: string,
): string | undefined {
  if (!isFields(value)) return undefined;
  const { fromInclusive, toExclusive, toInclusive, timeZone } = value;
  if (typeof fromInclusive !== 'string') return undefined;
  const zone = typeof timeZone === 'string' ? timeZone : undefined;
  const bounds = [fromInclusive, toExclusive ?? toInclusive]
    .filter(at => typeof at === 'string')
    .map(at => readableMoment(at, zone ?? zoneOfDevice));
  return bounds.join(' ~ ') + (zone ? ` (${zone})` : '');
}
export const periodFields = new Set([
  'fromInclusive',
  'toExclusive',
  'toInclusive',
  'timeZone',
  'dataAvailableThrough',
]);
export const isPeriod = (value: unknown): boolean =>
  isFields(value) &&
  typeof value.fromInclusive === 'string' &&
  Object.keys(value).every(field => periodFields.has(field));
