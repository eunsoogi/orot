import type { VisitQuestionEvidenceItem } from './taskContract';
import { periodQuestionQuantityFacts } from './periodQuestionFacts';
import { rejectedQuantityTransformation } from './questionFactPrecision';

import { readableMoment } from '../../aiFeatures/integration/readableHealthMaterial';
import { lengthsOfTime } from './questionLengthsOfTime';
import { typedVisitSources, visitSourceText } from './visitSourceText';
import { dateFacts, KOREAN_PARTIAL_DATE } from './questionFactDates';
import { namedInHealthPeriod } from './questionPeriodDates';
import {
  boundDatedQuestionFacts,
  type DatedEvidenceOwner,
} from './questionDatedEvidence';

function normalizeNumericValue(value: string): string {
  const normalized = value.includes(',')
    ? /^\d{1,3}(?:,\d{3})+(?:\.\d+)?$/u.test(value)
      ? value.replaceAll(',', '')
      : value.replace(',', '.')
    : value;
  const numeric = Number(normalized);
  return Number.isFinite(numeric) ? numeric.toString() : normalized;
}

// Preserve the denominator; Korean display units and their stored UCUM-like spelling are equivalent.
function normalizeUnit(unit: string): string {
  const normalized = unit.replaceAll(/\s+/gu, '').toLowerCase();
  return normalized === '회/분'
    ? 'count/min'
    : normalized === '회/초'
      ? 'count/s'
      : normalized;
}

const NUMERIC_FACT_PATTERN =
  /(?<![\d.,])([+\-−]?\d+(?:[.,]\d+)?(?:\s*\/\s*[+\-−]?\d+(?:[.,]\d+)?)?)(?:\s*(count\s*\/\s*(?:min|s)|회\s*\/\s*(?:분|초)|mmol\s*\/\s*l|mg\s*\/\s*(?:dl|kg|day|d)|ml\s*\/\s*day|mmhg|mcg|μg|µg|mg|kg|g|ml|l|cm|mm|°c|°f|℃|%|개월|시간|분|초|회|정|알|개|번|주|일|년|월))?(?![\d.,])/giu;

function structuredQuantityFacts(text: string): string[] {
  const separator = text.indexOf(': ');
  const json = separator < 0 ? text : text.slice(separator + 2);
  if (!json.trimStart().startsWith('{') && !json.trimStart().startsWith('['))
    return [];
  try {
    const facts: string[] = [];
    const visit = (value: unknown): void => {
      if (Array.isArray(value)) {
        value.forEach(visit);
        return;
      }
      if (!value || typeof value !== 'object') return;
      const object = value as Record<string, unknown>;
      // Domain quantity records encode related values as sibling `amount` and `unit` fields.
      if (
        typeof object.amount === 'number' &&
        Number.isFinite(object.amount) &&
        typeof object.unit === 'string' &&
        object.unit.trim()
      ) {
        facts.push(
          `${normalizeNumericValue(String(object.amount))}\u0000${normalizeUnit(object.unit)}`,
        );
      }
      Object.values(object).forEach(visit);
    };
    const parsed: unknown = JSON.parse(json);
    visit(parsed);
    if (text.startsWith('health_context: ')) {
      for (const { amount, unit } of periodQuestionQuantityFacts(parsed))
        facts.push(
          `${normalizeNumericValue(String(amount))}\u0000${normalizeUnit(unit)}`,
        );
    }
    return facts;
  } catch {
    return [];
  }
}

export function numericFacts(text: string): Set<string> {
  // Dates and clock values are separate facts; their components cannot authorize measurements.
  const withoutDates = text
    .replace(
      /(?<!\d)(?:19|20)\d{2}[-/.](?:0?[1-9]|1[0-2])[-/.](?:0?[1-9]|[12]\d|3[01])[T ]\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})/giu,
      ' ',
    )
    // A comma or a full stop after the clock belongs to the sentence.
    .replace(
      /(?<![\d.,])\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?!\d|[.,]\d)/gu,
      ' ',
    )
    .replace(
      /(?<!\d)((?:19|20)\d{2})[-/.](0?[1-9]|1[0-2])(?:[-/.](0?[1-9]|[12]\d|3[01]))?(?!\d)/gu,
      ' ',
    )
    .replace(
      /(?<!\d)((?:19|20)\d{2})\s*년\s*(0?[1-9]|1[0-2])\s*월(?:\s*(0?[1-9]|[12]\d|3[01])\s*일)?/gu,
      ' ',
    )
    .replace(KOREAN_PARTIAL_DATE, ' ')
    // A list/sentence delimiter cannot erase the preceding unit. Keep decimal
    // and grouping marks between digits; never turn a formatted number into two facts.
    .replace(/(?<!\d)[,.]|[,.](?!\d)/gu, ' ');
  const lengths = lengthsOfTime(withoutDates);
  const facts = new Set(
    [...lengths.rest.matchAll(NUMERIC_FACT_PATTERN)].map(
      ([, expression, unit]) => {
        const normalizedExpression = expression!
          .replaceAll('−', '-')
          .split('/')
          .map(value => normalizeNumericValue(value.trim()))
          .join('/');
        return `${normalizedExpression}\u0000${normalizeUnit(unit ?? '')}`;
      },
    ),
  );
  lengths.facts.forEach(fact => facts.add(fact));
  structuredQuantityFacts(text).forEach(fact => facts.add(fact));
  return facts;
}

/** Rejects dates and numeric values that do not occur in the appointment or cited source text. */
export function hasUnsupportedDateOrValue(
  text: string,
  citedEvidence: readonly VisitQuestionEvidenceItem[],
  appointmentDate?: string,
  owner?: DatedEvidenceOwner,
): boolean {
  return (
    unsupportedDateOrValueKind(text, citedEvidence, appointmentDate, owner) !==
    undefined
  );
}

/** Returns only a closed failure category, without exposing the questioned date or quantity. */
export function unsupportedDateOrValueKind(
  text: string,
  citedEvidence: readonly VisitQuestionEvidenceItem[],
  appointmentDate?: string,
  owner?: DatedEvidenceOwner,
):
  | 'date'
  | 'quantity_ratio'
  | 'quantity_unit'
  | 'quantity_precision'
  | 'quantity_value'
  | undefined {
  const sources = citedEvidence.map(visitSourceText);
  // A question names the local day that its writer read, never a UTC day.
  const sourceText = [
    readableMoment(appointmentDate ?? ''),
    ...sources.flatMap(source => [source.days, source.time]),
  ].join(' ');
  // Parse each source separately so adjacent appointment/time text cannot hide a JSON quantity object.
  const supportedNumbers = new Set(
    [
      appointmentDate ?? '',
      ...sources.flatMap(source => [
        source.typed,
        source.readable,
        source.time,
      ]),
    ].flatMap(value => [...numericFacts(value)]),
  );
  const unsupported = [...numericFacts(text)].find(
    value => !supportedNumbers.has(value),
  );
  if (unsupported) {
    const [expression, unit] = unsupported.split('\u0000');
    if (expression!.includes('/')) return 'quantity_ratio';
    for (const supported of supportedNumbers) {
      const [sourceExpression, sourceUnit] = supported.split('\u0000');
      if (expression === sourceExpression && unit !== sourceUnit)
        return 'quantity_unit';
      const actual = Number(expression);
      const source = Number(sourceExpression);
      // This tolerance classifies floating-point noise for diagnostics only; the claim stays rejected.
      if (
        unit === sourceUnit &&
        Number.isFinite(actual) &&
        Number.isFinite(source) &&
        Math.abs(actual - source) <=
          Number.EPSILON * Math.max(1, Math.abs(source)) * 8
      )
        return 'quantity_precision';
    }
    return (
      rejectedQuantityTransformation(
        Number(expression),
        unit ?? '',
        supportedNumbers,
      ) ?? 'quantity_value'
    );
  }

  const boundDates = boundDatedQuestionFacts(
    text,
    citedEvidence,
    numericFacts,
    readableMoment(appointmentDate ?? ''),
    owner,
  );
  if (!boundDates) return 'date';
  const supportedDates = [...dateFacts(sourceText), ...boundDates];
  const namedInPeriod = namedInHealthPeriod(typedVisitSources(citedEvidence));
  return dateFacts(text).some(
    date =>
      !supportedDates.some(
        supported =>
          (date.year === undefined || date.year === supported.year) &&
          date.month === supported.month &&
          (date.day === undefined || date.day === supported.day),
      ) && !namedInPeriod(date),
  )
    ? 'date'
    : undefined;
}
