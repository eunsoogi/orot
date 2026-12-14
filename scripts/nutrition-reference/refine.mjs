import {
  foodDisplayName,
  foodSearchName,
} from '../../apps/mobile/src/nutritionReference/foodSearchName.ts';
import { FOOD_KINDS, NUTRIENTS } from './sources.mjs';

/**
 * Refinement rules for one public nutrition record (product specification 15.1).
 *
 * - A blank source value stays missing (null) and never becomes 0; a source 0 stays 0.
 * - Values that are not numbers or are negative become missing.
 * - Rows without a food code or food name are dropped.
 * - Rows missing all of energy, carbohydrate, protein, and fat are dropped.
 * - Import, distribution, report-number, and origin columns are never kept.
 *
 * Nutrients are stored as integers in hundredths of the source unit, which keeps two decimal places exactly and
 * lets SQLite store them as compact varints instead of 8-byte floats.
 */

export const DROP_REASONS = Object.freeze({
  missingKey: 'missing_food_code_or_name',
  missingMacros: 'missing_energy_and_macronutrients',
  duplicateCode: 'duplicate_food_code_older_or_equal',
});

const NOT_APPLICABLE = new Set(['', '해당없음', '-']);

/** Parses one nutrient cell into hundredths, or null when the source has no usable value. */
export function nutrientHundredths(value) {
  const text = String(value ?? '')
    .trim()
    .replaceAll(',', '');
  if (text === '' || !/^[+]?\d*\.?\d+(e[+-]?\d+)?$/i.test(text)) return null;
  const number = Number(text);
  if (!Number.isFinite(number) || number < 0) return null;
  return Math.round(number * 100);
}

/** Keeps an optional text cell, mapping the portal's "not applicable" placeholders to null. */
export function optionalText(value) {
  const text = foodDisplayName(String(value ?? ''));
  return NOT_APPLICABLE.has(text) ? null : text;
}

/** Converts `YYYY-MM-DD` into the integer YYYYMMDD, or null when the date is not well formed. */
export function compactDate(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value ?? '').trim());
  return match ? Number(`${match[1]}${match[2]}${match[3]}`) : null;
}

/**
 * Returns `{ entry }` for a kept record or `{ dropped: reason }`.
 *
 * Dish records carry "1인(회)분량 참고량"; processed records carry "1회 섭취참고량" and the manufacturer. Both carry
 * the whole-food weight "식품중량". Serving texts are kept verbatim because the specification chooses the serving
 * at the moment a food is added to a meal, and some processed-food servings are free text.
 */
export function refineRecord(record, dataset) {
  const code = String(record['식품코드'] ?? '').trim();
  const name = foodDisplayName(String(record['식품명'] ?? ''));
  const searchName = foodSearchName(name);
  if (!code || !name || !searchName) return { dropped: DROP_REASONS.missingKey };
  const nutrients = NUTRIENTS.map(({ column }) => nutrientHundredths(record[column]));
  if (nutrients.slice(0, 4).every((value) => value === null)) {
    return { dropped: DROP_REASONS.missingMacros };
  }
  const representative = optionalText(record['대표식품명']);
  return {
    entry: {
      code,
      kind: dataset.kind,
      name,
      searchName,
      representative,
      representativeSearchName: representative ? foodSearchName(representative) : null,
      category: optionalText(record['식품대분류명']),
      // The dish source names the café operator 업체명, not 제조사명.
      manufacturer:
        dataset.kind === FOOD_KINDS.dish
          ? (optionalText(record['업체명']) ?? optionalText(record['제조사명']))
          : optionalText(record['제조사명']),
      source: optionalText(record['출처명']),
      nutrientBasis: optionalText(record['영양성분함량기준량']),
      servingReference: optionalText(record['1인(회)분량 참고량'] ?? record['1회 섭취참고량']),
      foodWeight: optionalText(record['식품중량']),
      nutrients,
      createdOn: compactDate(record['데이터생성일자']),
    },
  };
}

/**
 * Keeps one entry per food code: the record with the latest creation date wins, and the first one read wins a
 * tie, so rebuilding from the same files is deterministic.
 */
export function keepLatestByCode(entries, entry) {
  const previous = entries.get(entry.code);
  if (!previous) {
    entries.set(entry.code, entry);
    return null;
  }
  if ((entry.createdOn ?? 0) > (previous.createdOn ?? 0)) entries.set(entry.code, entry);
  return DROP_REASONS.duplicateCode;
}

/** Orders entries by dataset kind, then name length, then name, matching the search tie-break rule. */
export function compareEntries(left, right) {
  return (
    left.kind - right.kind ||
    [...left.name].length - [...right.name].length ||
    (left.name < right.name ? -1 : left.name > right.name ? 1 : 0) ||
    (left.code < right.code ? -1 : left.code > right.code ? 1 : 0)
  );
}
