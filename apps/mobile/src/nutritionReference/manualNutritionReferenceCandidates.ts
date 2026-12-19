import {
  LABEL_JOINS,
  NUTRITION_REFERENCE_KINDS,
  NUTRITION_REFERENCE_SELECT,
  type NutritionReferenceIndexMode,
  type NutritionReferenceKind,
  type NutritionReferenceQuery,
  type NutritionReferenceSqlValue,
} from './nutritionReferenceQuery';
import { foodSearchName } from './foodSearchName';
import {
  manualNameKeys,
  manualSearchTerms,
  shortHangulEdits,
} from './manualNutritionReferenceKeys';

const PER_PROBE = 18;
const MAX_LEGACY_POSTINGS = 36;
const MAX_LABEL_KEYS = 6;
export const MAX_MANUAL_FOOD_QUERY_LENGTH = 80;

const EXACT_IDENTITY_BUCKET =
  'SELECT f.id FROM food f INDEXED BY food_search_name WHERE f.search_name = ?';

function candidateRows(
  ctes: readonly string[],
  probes: readonly string[],
  parameters: NutritionReferenceSqlValue[],
): NutritionReferenceQuery | null {
  if (!probes.length) return null;
  return {
    sql:
      'WITH ' +
      [
        ...ctes,
        'probes(id) AS (' +
          probes
            .map(probe => 'SELECT id FROM (' + probe + ')')
            .join(' UNION ') +
          ')',
      ].join(', ') +
      '\n' +
      NUTRITION_REFERENCE_SELECT +
      ', 4 AS tier\nFROM probes CROSS JOIN food f ON f.id = probes.id' +
      LABEL_JOINS +
      '\nORDER BY f.id',
    parameters,
  };
}

export function exactManualNutritionIdentityBucket(product: string) {
  const key = foodSearchName(product);
  return key && [...key].length <= MAX_MANUAL_FOOD_QUERY_LENGTH
    ? candidateRows([], [EXACT_IDENTITY_BUCKET], [key])
    : null;
}

/** Broad probes keep bounded postings. All also compares the exact indexed
 * equality bucket before paging: this key folds literal product punctuation,
 * so stopping at the first 18 or 30 rows could hide the stronger identity.
 * Even older bundles have the exact index; this is not a prefix/corpus scan. */
export function buildManualNutritionCandidates(
  raw: string,
  product: string,
  hints: readonly string[],
  indexMode: NutritionReferenceIndexMode,
  kind: NutritionReferenceKind | undefined,
  knownManufacturer?: string,
  kindIndexes = false,
  explicitProductVariant = false,
  includeExactIdentityBucket = false,
): NutritionReferenceQuery | null {
  const key = foodSearchName(raw);
  const chars = [...key].length;
  if (!chars || chars > MAX_MANUAL_FOOD_QUERY_LENGTH) return null;
  const size = indexMode === 'trigram' ? 3 : 2;
  const edits = shortHangulEdits(foodSearchName(product));
  const probes =
    includeExactIdentityBucket && kind === undefined
      ? [EXACT_IDENTITY_BUCKET]
      : [];
  const parameters: NutritionReferenceSqlValue[] = probes.length ? [key] : [];
  if (indexMode === 'none' || chars < 2 || (chars < size && !edits.length))
    return candidateRows([], probes, parameters);
  const terms = manualSearchTerms(raw);
  const { grams, prefixes, exact } = manualNameKeys(
    terms,
    product,
    hints,
    key,
    size,
  );
  const kindCode =
    kind === undefined ? undefined : NUTRITION_REFERENCE_KINDS[kind];
  const seekKind = kindIndexes && kindCode !== undefined;
  const kindClause = seekKind ? 'f.kind = ? AND ' : '';
  const kindIndex = seekKind ? 'food_kind_search_name' : 'food_search_name';
  const rawLimit = kindCode === undefined ? PER_PROBE : MAX_LEGACY_POSTINGS;
  const add = (
    statement: string,
    args: NutritionReferenceSqlValue[],
    scoped = false,
  ) => {
    parameters.push(...args);
    const filter = kindCode !== undefined && !scoped;
    if (filter) parameters.push(kindCode);
    probes.push(
      'SELECT raw.id FROM (' +
        statement +
        ') raw' +
        (filter
          ? ' CROSS JOIN food scoped ON scoped.id = raw.id WHERE scoped.kind = ?'
          : '') +
        ' LIMIT ' +
        PER_PROBE,
    );
  };
  for (const gram of grams) {
    const trigram = indexMode === 'trigram';
    add(
      trigram
        ? 'SELECT rowid AS id FROM food_trigram WHERE food_trigram MATCH ? ORDER BY rowid LIMIT ?'
        : 'SELECT food_id AS id FROM food_bigram WHERE gram = ? ORDER BY food_id LIMIT ?',
      [trigram ? '"' + gram + '"' : gram, rawLimit],
    );
  }
  for (const prefix of prefixes) {
    add(
      'SELECT f.id FROM food f INDEXED BY ' +
        kindIndex +
        ' WHERE ' +
        kindClause +
        'f.search_name >= ? AND f.search_name < ? ORDER BY f.search_name, f.id LIMIT ?',
      [
        ...(seekKind ? [kindCode] : []),
        prefix,
        prefix + '\u{10ffff}',
        seekKind ? PER_PROBE : rawLimit,
      ],
      seekKind,
    );
  }
  const ctes: string[] = [];
  const keys: NutritionReferenceSqlValue[] = [];
  const seekSpellingRanges = (
    name: string,
    keysForProbe: readonly string[],
  ) => {
    if (!keysForProbe.length) return;
    keys.push(...keysForProbe);
    ctes.push(
      name +
        '(lo) AS (VALUES ' +
        keysForProbe.map(() => '(?)').join(', ') +
        ')',
    );
    add(
      'SELECT f.id FROM ' +
        name +
        ' s CROSS JOIN food f INDEXED BY ' +
        kindIndex +
        ' ON ' +
        kindClause +
        'f.search_name >= s.lo AND f.search_name < (s.lo || char(1114111)) LIMIT ?',
      [...(seekKind ? [kindCode] : []), seekKind ? PER_PROBE : rawLimit],
      seekKind,
    );
  };
  // First seek a whole corrected product. Also try a tightly bounded corrected
  // leading label plus the next exact variant token. This retrieves spelling
  // variants of source labels without relaxing retail identity in the ranker.
  seekSpellingRanges('spelling', edits);
  if (explicitProductVariant && (kind === undefined || kind === 'processed')) {
    const first = foodSearchName(terms[0] ?? '');
    const anchor = [...foodSearchName(terms[1] ?? '')].slice(0, 2).join('');
    if (/^[가-힣]{2,3}$/u.test(first) && [...anchor].length === 2)
      seekSpellingRanges(
        'label_spelling',
        shortHangulEdits(first).map(edit => edit + anchor),
      );
  }
  if (exact.length) {
    keys.push(...exact);
    ctes.push(
      'permutation(name) AS (VALUES ' + exact.map(() => '(?)').join(', ') + ')',
    );
    add(
      'SELECT f.id FROM permutation p CROSS JOIN food f INDEXED BY ' +
        kindIndex +
        ' ON ' +
        kindClause +
        'f.search_name = p.name LIMIT ?',
      [...(seekKind ? [kindCode] : []), seekKind ? PER_PROBE : rawLimit],
      seekKind,
    );
  }
  // A producer may only be named in the manufacturer field. Its first few
  // normalized label IDs and their indexed food postings are both bounded.
  const producers = [
    ...new Set(
      [
        knownManufacturer,
        terms[0],
        terms.at(-1),
        terms.slice(0, 2).join(''),
        terms.slice(-2).join(''),
      ]
        .map(name => foodSearchName(name ?? ''))
        .filter(name => name.length >= 2),
    ),
  ];
  for (const producer of producers) {
    add(
      'SELECT f.id FROM (SELECT id FROM label WHERE search_text = ? ' +
        'ORDER BY id LIMIT ?) m CROSS JOIN food f INDEXED BY ' +
        (seekKind ? 'food_manufacturer_kind' : 'food_manufacturer') +
        ' ON ' +
        kindClause +
        'f.manufacturer_id = m.id LIMIT ?',
      [
        producer,
        MAX_LABEL_KEYS,
        ...(seekKind ? [kindCode] : []),
        seekKind ? PER_PROBE : rawLimit,
      ],
      seekKind,
    );
  }
  return candidateRows(ctes, probes, [...keys, ...parameters]);
}
