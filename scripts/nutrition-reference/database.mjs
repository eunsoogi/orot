/**
 * Writes the read-only nutrition reference database consumed by the on-device food search.
 *
 * Layout choices that keep the bundled file small:
 * - `food.id` follows the search tie-break order (kind, name length, name), so `ORDER BY id` is the tie-break.
 * - Repeated texts (representative name, category, manufacturer, source, nutrient basis) live once in `label`.
 * - Nutrients are integer hundredths; a missing value is SQL NULL and costs no record space.
 * The database holds public reference data only and never any user data, so it is not encrypted.
 */

import { foodSearchName } from '../../apps/mobile/src/nutritionReference/foodSearchName.ts';

export const SCHEMA_VERSION = 1;
export const INDEX_MODES = Object.freeze(['none', 'trigram', 'bigram']);

const NUTRIENT_COLUMNS = [
  'energy_kcal',
  'carbohydrate_g',
  'protein_g',
  'fat_g',
  'sugars_g',
  'dietary_fiber_g',
  'sodium_mg',
  'cholesterol_mg',
  'saturated_fat_g',
  'trans_fat_g',
];

const SCHEMA = `
CREATE TABLE label (
  id INTEGER PRIMARY KEY,
  text TEXT NOT NULL UNIQUE,
  search_text TEXT NOT NULL
);
CREATE TABLE food (
  id INTEGER PRIMARY KEY,
  code TEXT NOT NULL,
  kind INTEGER NOT NULL,
  name TEXT NOT NULL,
  search_name TEXT NOT NULL,
  representative_id INTEGER REFERENCES label(id),
  category_id INTEGER REFERENCES label(id),
  manufacturer_id INTEGER REFERENCES label(id),
  source_id INTEGER REFERENCES label(id),
  nutrient_basis_id INTEGER REFERENCES label(id),
  serving_reference TEXT,
  food_weight TEXT,
  ${NUTRIENT_COLUMNS.map((column) => `${column} INTEGER`).join(',\n  ')},
  created_on INTEGER
);
CREATE TABLE metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID;
`;

/**
 * Index modes measured for the size and latency decision:
 * - `none`: no search index; queries scan `search_name`.
 * - `trigram`: FTS5 trigram index over `search_name` (contentless, detail=none). Queries of three or more
 *   characters use it as a candidate filter and confirm with `instr`; shorter queries scan.
 * - `bigram`: auxiliary `(gram, food_id)` table of distinct two-character grams, so two-character queries (most
 *   Korean food words) also avoid a scan; one-character queries scan.
 */
const INDEX_SQL = {
  none: [],
  trigram: [
    "CREATE VIRTUAL TABLE food_trigram USING fts5(search_name, content='', tokenize='trigram', detail=none, columnsize=0)",
    'INSERT INTO food_trigram(rowid, search_name) SELECT id, search_name FROM food',
    "INSERT INTO food_trigram(food_trigram) VALUES('optimize')",
  ],
  bigram: [
    'CREATE TABLE food_bigram (gram TEXT NOT NULL, food_id INTEGER NOT NULL, PRIMARY KEY (gram, food_id)) WITHOUT ROWID',
  ],
};

/** Creates the database at `database` (a node:sqlite DatabaseSync) from refined, ordered entries. */
export function writeReferenceDatabase(database, entries, { indexMode, metadata }) {
  if (!INDEX_MODES.includes(indexMode)) throw new Error(`Unknown index mode: ${indexMode}`);
  database.exec('PRAGMA journal_mode = OFF; PRAGMA synchronous = OFF; PRAGMA page_size = 4096;');
  database.exec(SCHEMA);
  database.exec('BEGIN');
  // One label row per text, shared by every role. A text first stored for a category
  // gains its search text when used as a representative name or manufacturer.
  const labels = new Map();
  const insertLabel = database.prepare(
    'INSERT INTO label (id, text, search_text) VALUES (?, ?, ?)',
  );
  const setSearchText = database.prepare('UPDATE label SET search_text = ? WHERE id = ?');
  const labelId = (text, searchText) => {
    if (text === null) return null;
    let label = labels.get(text);
    if (label === undefined) {
      label = { id: labels.size + 1, searchText: searchText ?? '' };
      labels.set(text, label);
      insertLabel.run(label.id, text, label.searchText);
    } else if (searchText && !label.searchText) {
      label.searchText = searchText;
      setSearchText.run(searchText, label.id);
    }
    return label.id;
  };
  const insertFood = database.prepare(
    `INSERT INTO food VALUES (${Array.from({ length: 13 + NUTRIENT_COLUMNS.length }, () => '?').join(', ')})`,
  );
  if (indexMode === 'bigram') database.exec(INDEX_SQL.bigram[0]);
  const insertGram =
    indexMode === 'bigram' ? database.prepare('INSERT INTO food_bigram VALUES (?, ?)') : null;
  entries.forEach((entry, index) => {
    const id = index + 1;
    insertFood.run(
      id,
      entry.code,
      entry.kind,
      entry.name,
      entry.searchName,
      labelId(entry.representative, entry.representativeSearchName),
      labelId(entry.category),
      labelId(entry.manufacturer, entry.manufacturer ? foodSearchName(entry.manufacturer) : null),
      labelId(entry.source),
      labelId(entry.nutrientBasis),
      entry.servingReference,
      entry.foodWeight,
      ...entry.nutrients,
      entry.createdOn,
    );
    if (insertGram) for (const gram of bigrams(entry.searchName)) insertGram.run(gram, id);
  });
  const insertMetadata = database.prepare('INSERT INTO metadata VALUES (?, ?)');
  for (const [key, value] of Object.entries({
    ...metadata,
    schemaVersion: SCHEMA_VERSION,
    indexMode,
    ...(indexMode !== 'none' ? { manualKindIndexes: 1 } : {}),
  })) {
    insertMetadata.run(key, String(value));
  }
  database.exec('COMMIT');
  // The representative-name tier looks foods up by label, so both sides of that join are indexed.
  database.exec('CREATE INDEX label_search_text ON label(search_text)');
  // Exact and prefix tiers read this index instead of scanning every food.
  database.exec('CREATE INDEX food_search_name ON food(search_name)');
  database.exec('CREATE INDEX food_representative ON food(representative_id)');
  database.exec('CREATE INDEX food_manufacturer ON food(manufacturer_id)');
  // The manual similarity picker needs category bounds even when thousands of
  // other-category rows start with the same name or use the same manufacturer.
  if (indexMode !== 'none') {
    database.exec('CREATE INDEX food_kind_search_name ON food(kind, search_name)');
    database.exec('CREATE INDEX food_manufacturer_kind ON food(manufacturer_id, kind)');
  }
  if (indexMode === 'trigram') for (const statement of INDEX_SQL.trigram) database.exec(statement);
  database.exec('ANALYZE; VACUUM;');
}

/** Distinct two-character grams of a normalized name, by Unicode code point. */
export function bigrams(searchName) {
  const characters = [...searchName];
  const grams = new Set();
  for (let index = 0; index + 1 < characters.length; index += 1) {
    grams.add(characters[index] + characters[index + 1]);
  }
  return grams;
}

export { NUTRIENT_COLUMNS };
