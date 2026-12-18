import {
  americanoReferenceSearch,
  exactIcedAmericanoNames,
  preferredIcedAmericanoRows,
} from './americanoReferenceSearch.ts';
import { foodSearchName } from './foodSearchName.ts';

/**
 * SQL for searching the bundled nutrition reference database (product specification 15.3).
 *
 * Ranking tiers, best first: name equals the query, representative food name equals the query, name starts
 * with the query, name contains the query. Within a tier the stored id order applies, which the reference build
 * assigns as dish, raw ingredient, processed product, then shorter name first. Personal foods are searched
 * separately from the encrypted user database and are always listed before these results.
 *
 * Candidate selection depends on the index the bundled file was built with (`metadata.indexMode`):
 * - `trigram`: queries of three or more characters intersect the trigram index, then confirm with `instr`
 *   because a contentless index cannot check order. Shorter queries scan `search_name`.
 * - `bigram`: queries of two or more characters intersect the two-character gram table, then confirm.
 * - `none`: every query scans `search_name`.
 * This module only builds SQL and parameters; it never opens a database or touches the network.
 */

export const NUTRITION_REFERENCE_KINDS = Object.freeze({
  dish: 0,
  raw: 1,
  processed: 2,
});
export type NutritionReferenceKind = keyof typeof NUTRITION_REFERENCE_KINDS;
export type NutritionReferenceIndexMode = 'none' | 'trigram' | 'bigram';
export type NutritionReferenceSqlValue = string | number | null;

export const NUTRITION_REFERENCE_RESULT_LIMIT = 30;
const MAX_INDEX_GRAMS = 6;

export type NutritionReferenceQuery = {
  sql: string;
  parameters: NutritionReferenceSqlValue[];
};

export const NUTRITION_REFERENCE_SELECT = `
SELECT f.id, f.code, f.kind, f.name, f.serving_reference, f.food_weight,
  f.energy_kcal, f.carbohydrate_g, f.protein_g, f.fat_g, f.sugars_g, f.dietary_fiber_g,
  f.sodium_mg, f.cholesterol_mg, f.saturated_fat_g, f.trans_fat_g, f.created_on,
  representative.text AS representative, category.text AS category,
  manufacturer.text AS manufacturer, source.text AS source, basis.text AS nutrient_basis`;

export const LABEL_JOINS = `
LEFT JOIN label representative ON representative.id = f.representative_id
LEFT JOIN label category ON category.id = f.category_id
LEFT JOIN label manufacturer ON manufacturer.id = f.manufacturer_id
LEFT JOIN label source ON source.id = f.source_id
LEFT JOIN label basis ON basis.id = f.nutrient_basis_id`;

function grams(text: string, size: number): string[] {
  const characters = [...text];
  const result = new Set<string>();
  for (let index = 0; index + size <= characters.length; index += 1) {
    result.add(characters.slice(index, index + size).join(''));
  }
  // Spread grams across the query so a long query still constrains both ends with few lookups.
  const all = [...result];
  if (all.length <= MAX_INDEX_GRAMS) return all;
  const step = (all.length - 1) / (MAX_INDEX_GRAMS - 1);
  return Array.from(
    { length: MAX_INDEX_GRAMS },
    (_, index) => all[Math.round(index * step)],
  );
}

function containsCandidates(
  query: string,
  indexMode: NutritionReferenceIndexMode,
): { sql: string; parameters: NutritionReferenceSqlValue[] } {
  const length = [...query].length;
  if (indexMode === 'trigram' && length >= 3) {
    const match = grams(query, 3)
      .map(gram => `"${gram.replaceAll('"', '""')}"`)
      .join(' AND ');
    return {
      sql: 'f.id IN (SELECT rowid FROM food_trigram WHERE food_trigram MATCH ?) AND instr(f.search_name, ?) > 0',
      parameters: [match, query],
    };
  }
  if (indexMode === 'bigram' && length >= 2) {
    const selected = grams(query, 2);
    return {
      sql: `f.id IN (${selected.map(() => 'SELECT food_id FROM food_bigram WHERE gram = ?').join(' INTERSECT ')}) AND instr(f.search_name, ?) > 0`,
      parameters: [...selected, query],
    };
  }
  return { sql: 'instr(f.search_name, ?) > 0', parameters: [query] };
}

/** The same public food rows and label tables serve complete café queries.
 * Name order may vary by the source; named brands still require an exact source label. */
function cafeCandidates(
  query: string,
  options: {
    indexMode: NutritionReferenceIndexMode;
    kind?: NutritionReferenceKind;
  },
  limit: number,
): NutritionReferenceQuery | null {
  const cafe = americanoReferenceSearch(query);
  if (!cafe) return null;
  const names = ['아메리카노', 'americano'].map(name =>
    containsCandidates(name, options.indexMode),
  );
  const nameSql = names.map(name => `(${name.sql})`).join(' OR ');
  const cold = cafe.cold
    ? " AND (instr(f.search_name, '아이스') > 0 OR instr(f.search_name, 'iced') > 0 OR instr(f.search_name, 'iceamericano') > 0 OR instr(f.search_name, 'americanoice') > 0)"
    : '';
  // A suffix may be a product descriptor rather than a café. In that
  // literal case retain the old full-name contains match without ignoring it.
  const nameMatch = cafe.literalLabel
    ? 'instr(f.search_name, ?) > 0'
    : 'f.search_name = ?';
  const brand = cafe.manufacturer
    ? ` AND (f.manufacturer_id IN (SELECT id FROM label WHERE search_text = ?) OR ${nameMatch})`
    : '';
  const kind =
    options.kind === undefined ? [] : [NUTRITION_REFERENCE_KINDS[options.kind]];
  const exact = cafe.cold
    ? exactIcedAmericanoNames
    : ['아메리카노', '커피아메리카노', '카페아메리카노'];
  // Generic queries should not fill the first page with one café's sizes.
  // Prefer one source-listed unbranded dish and the verified named entries.
  const featured = cafe.cold && !cafe.manufacturer;
  const featuredOrder = featured
    ? `CASE
        WHEN f.id = (SELECT MIN(m.id) FROM matches m JOIN food g ON g.id = m.id
          WHERE m.tier = 0 AND g.kind = 0 AND g.manufacturer_id IS NULL) THEN 0
        WHEN (f.code, manufacturer.search_text) IN (
          ${preferredIcedAmericanoRows.map(() => '(?, ?)').join(', ')}
        ) THEN 1
        ELSE 2
      END, `
    : '';
  return {
    sql: `WITH matches AS (
  SELECT f.id, CASE WHEN f.search_name IN (${exact.map(() => '?').join(', ')}) THEN 0 ELSE 3 END AS tier
  FROM food f
  WHERE (${nameSql})${cold}${brand}${kind.length ? ' AND f.kind = ?' : ''}
)
${NUTRITION_REFERENCE_SELECT}, matches.tier
FROM matches JOIN food f ON f.id = matches.id${LABEL_JOINS}
ORDER BY ${featuredOrder}matches.tier, f.id
LIMIT ?`,
    parameters: [
      ...exact,
      ...names.flatMap(name => name.parameters),
      ...(cafe.manufacturer ? [cafe.manufacturer, query] : []),
      ...kind,
      ...(featured ? preferredIcedAmericanoRows.flatMap(row => [...row]) : []),
      limit,
    ],
  };
}

/**
 * Builds the ranked search for user input, or null when nothing searchable remains after normalization.
 * `kind` narrows results to one dataset for the result-type filter (dish, raw ingredient, processed product).
 *
 * Each tier is a separate `ORDER BY id LIMIT n` branch that excludes the better tiers, so SQLite stops reading as
 * soon as a tier has enough rows: exact and prefix matches use the `search_name` index, and the contains tier
 * walks foods in id order instead of ranking every match. The union is already in final order.
 */
export function buildNutritionReferenceSearch(
  input: string,
  options: {
    indexMode: NutritionReferenceIndexMode;
    kind?: NutritionReferenceKind;
    limit?: number;
    exactUnbranded?: true;
  },
): NutritionReferenceQuery | null {
  const query = foodSearchName(input);
  if (!query) return null;
  const limit = options.limit ?? NUTRITION_REFERENCE_RESULT_LIMIT;
  // Photo recognition must never rank a partial name or a branded product as an exact dish.
  if (options.exactUnbranded) {
    const kind =
      options.kind === undefined
        ? []
        : [NUTRITION_REFERENCE_KINDS[options.kind]];
    return {
      sql: `${NUTRITION_REFERENCE_SELECT}, 0 AS tier FROM food f${LABEL_JOINS}
WHERE f.search_name = ? AND f.manufacturer_id IS NULL${kind.length ? ' AND f.kind = ?' : ''}
ORDER BY f.id LIMIT ?`,
      parameters: [query, ...kind, limit],
    };
  }
  const cafe = cafeCandidates(query, options, limit);
  if (cafe) return cafe;
  const kindSql = options.kind === undefined ? '' : ' AND f.kind = ?';
  const kind =
    options.kind === undefined ? [] : [NUTRITION_REFERENCE_KINDS[options.kind]];
  const representative =
    'f.representative_id IN (SELECT id FROM label WHERE search_text = ?)';
  // Prefix range on the indexed column: every string starting with the query sorts in [query, query + U+10FFFF).
  const prefix = 'f.search_name >= ? AND f.search_name < ?';
  const upper = `${query}\u{10FFFF}`;
  const contains = containsCandidates(query, options.indexMode);
  const branch = (tier: number, where: string) =>
    `SELECT * FROM (SELECT f.id, ${tier} AS tier FROM food f WHERE ${where}${kindSql} ORDER BY f.id LIMIT ?)`;
  const ranked = [
    branch(0, 'f.search_name = ?'),
    branch(1, `${representative} AND f.search_name <> ?`),
    branch(2, `${prefix} AND f.search_name <> ? AND NOT ${representative}`),
    branch(3, `${contains.sql} AND NOT (${prefix}) AND NOT ${representative}`),
  ].join('\nUNION ALL\n');
  const sql = `${NUTRITION_REFERENCE_SELECT}, ranked.tier
FROM (${ranked}) ranked
JOIN food f ON f.id = ranked.id${LABEL_JOINS}
ORDER BY ranked.tier, ranked.id
LIMIT ?`;
  return {
    sql,
    parameters: [
      query,
      ...kind,
      limit,
      query,
      query,
      ...kind,
      limit,
      query,
      upper,
      query,
      query,
      ...kind,
      limit,
      ...contains.parameters,
      query,
      upper,
      query,
      ...kind,
      limit,
      limit,
    ],
  };
}

export { grams as nutritionReferenceIndexGrams };
