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

const LABEL_JOINS = `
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
  },
): NutritionReferenceQuery | null {
  const query = foodSearchName(input);
  if (!query) return null;
  const limit = options.limit ?? NUTRITION_REFERENCE_RESULT_LIMIT;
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
