import { formatLocaleDateTime } from '../i18n/dateDisplay';
import { t } from '../i18n';
import type { JsonObject } from '@orot/model-runtime';
import { healthContextDays } from '../healthEvidence/healthContext/window';

export type ComputedFact = Record<string, unknown>;
export const factObject = (value: unknown): value is ComputedFact =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);
export const finiteFact = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

export interface StatisticChoice {
  readonly key: string;
  readonly description: string;
  readonly texts: Readonly<Record<string, string>>;
  /** Equal source facts can share their label without changing the required selectors. */
  readonly displayGroup?: { readonly label: string; readonly member: string };
}

/** Selectors carry no model-authored amounts or claims. Every accepted choice binds
 * to a precomputed source value; missing/extra keys never become a partial result. */
export function statisticChoiceSchema(
  choices: readonly StatisticChoice[],
): JsonObject {
  return {
    type: 'object',
    additionalProperties: false,
    required: choices.map(choice => choice.key),
    properties: Object.fromEntries(
      choices.map(choice => [
        choice.key,
        {
          type: 'string',
          enum: Object.keys(choice.texts),
          description: choice.description,
        },
      ]),
    ),
  };
}

export function renderStatisticChoices(
  value: unknown,
  choices: readonly StatisticChoice[],
  maxCharacters = Infinity,
): string | undefined {
  if (!factObject(value) || Object.keys(value).length !== choices.length)
    return;
  const texts: string[] = [];
  const groups = new Map<string, string[]>();
  for (const choice of choices) {
    const selected = value[choice.key];
    if (typeof selected !== 'string' || !Object.hasOwn(choice.texts, selected))
      return;
    if (choice.displayGroup) {
      const { label, member } = choice.displayGroup;
      if (!groups.has(label)) groups.set(label, []);
      groups.get(label)!.push(member);
    } else {
      texts.push(choice.texts[selected]!);
    }
  }
  // Required observations and individual instructions retain their full text.
  // Only redundant catalog presentation can yield to the section budget.
  let used = texts.join('\n').length;
  for (const [label, members] of groups) {
    const full = `${label}: ${members.join(', ')}.`;
    const remaining = maxCharacters - used - (texts.length ? 1 : 0);
    const line =
      full.length <= remaining
        ? full
        : t('computedTopic.catalogNamesInEvidence', {
            label,
            count: members.length,
          });
    if (line.length > remaining) continue;
    used += line.length + (texts.length ? 1 : 0);
    texts.push(line);
  }
  return texts.join('\n');
}

/** Source occurrence times use its explicit calendar zone; absent zones are visibly UTC. */
export function statisticSourceTime(
  value: unknown,
  source: ComputedFact,
): string | undefined {
  if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))) return;
  const zone =
    factObject(source.period) && typeof source.period.timeZone === 'string'
      ? source.period.timeZone
      : 'UTC';
  try {
    return `${formatLocaleDateTime(new Date(value), 'ko-KR', { timeZone: zone })} (${zone})`;
  } catch {
    return `${new Date(value).toISOString()} (UTC)`;
  }
}

/** The exclusive endpoint is not another recorded day. Calendar labels use the
 * original source zone; partial-day coverage remains explicit. */
export function statisticSourcePeriod(
  source: ComputedFact,
  partialDaySuffix = t('computedTopic.partialDaySuffix'),
): string | undefined {
  const period = source.period;
  if (
    !factObject(period) ||
    typeof period.fromInclusive !== 'string' ||
    typeof period.toExclusive !== 'string' ||
    typeof period.timeZone !== 'string'
  )
    return;
  try {
    const days = healthContextDays({
      fromInclusive: period.fromInclusive,
      toExclusive: period.toExclusive,
      timeZone: period.timeZone,
    });
    if (!days.length) return;
    const partial =
      days.some(day => day.partial) ||
      (Array.isArray(source.partialDates) && source.partialDates.length > 0);
    return t('computedTopic.sourcePeriod', {
      first: days[0]!.date,
      last: days.at(-1)!.date,
      zone: period.timeZone,
      partial: partial ? partialDaySuffix : '',
    });
  } catch {
    return;
  }
}
