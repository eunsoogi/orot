import {
  buildNutritionReferenceSearch,
  NUTRITION_REFERENCE_KINDS,
  type NutritionReferenceIndexMode,
  type NutritionReferenceKind,
  type NutritionReferenceSqlValue,
} from './nutritionReferenceQuery.ts';

/**
 * On-device search over the bundled public nutrition reference database (product specification 15.1-15.3).
 *
 * The caller supplies an executor bound to the read-only bundled file; this module never opens files and never
 * makes network requests, so queries and chosen foods stay on the device. Missing nutrient values stay null and
 * are never turned into zero.
 */

export const NUTRITION_REFERENCE_SCHEMA_VERSION = 1;

export const NUTRITION_REFERENCE_NUTRIENT_KEYS = [
  'energyKcal',
  'carbohydrateG',
  'proteinG',
  'fatG',
  'sugarsG',
  'sodiumMg',
  'fiberG',
  'saturatedFatG',
  'transFatG',
  'cholesterolMg',
] as const;
export type NutritionReferenceNutrientKey =
  (typeof NUTRITION_REFERENCE_NUTRIENT_KEYS)[number];
export type NutritionReferenceNutrients = Record<
  NutritionReferenceNutrientKey,
  number | null
>;

const NUTRIENT_COLUMNS: Record<NutritionReferenceNutrientKey, string> = {
  energyKcal: 'energy_kcal',
  carbohydrateG: 'carbohydrate_g',
  proteinG: 'protein_g',
  fatG: 'fat_g',
  sugarsG: 'sugars_g',
  sodiumMg: 'sodium_mg',
  fiberG: 'dietary_fiber_g',
  saturatedFatG: 'saturated_fat_g',
  transFatG: 'trans_fat_g',
  cholesterolMg: 'cholesterol_mg',
};

const MATCH_TIERS = [
  'exact',
  'representative',
  'prefix',
  'contains',
  'similarity',
] as const;
export type NutritionReferenceMatch = (typeof MATCH_TIERS)[number];

export type NutritionReferenceFood = {
  /** Public food code; with `dataVersion` it identifies the food in a saved meal's `foodRef`. */
  code: string;
  dataVersion: string;
  kind: NutritionReferenceKind;
  name: string;
  representativeName: string | null;
  category: string | null;
  /** The public source's manufacturer or café operator; distinguishes otherwise identical names. */
  manufacturer: string | null;
  /** The source's own "출처명", shown on the food detail. */
  sourceName: string | null;
  /** The amount the nutrient values describe, such as "100g" or "100ml", as written in the source. */
  nutrientBasis: string | null;
  servingReference: string | null;
  foodWeight: string | null;
  /** Nutrients for `nutrientBasis`; null means the source had no value. */
  nutrients: NutritionReferenceNutrients;
  /** Source creation date `YYYY-MM-DD`, or null when the source date was malformed. */
  createdOn: string | null;
  match: NutritionReferenceMatch;
};

export type NutritionReferenceExecutor = {
  execute(
    sql: string,
    parameters?: NutritionReferenceSqlValue[],
  ): Promise<{ rows: ReadonlyArray<Record<string, unknown>> }>;
};

export type NutritionReferenceSearch = {
  readonly dataVersion: string;
  readonly manualKindIndexes?: true;
  readonly indexMode: NutritionReferenceIndexMode;
  readOrigin(code: string, version: string): Promise<string | null>;
  search(
    input: string,
    options?: {
      kind?: NutritionReferenceKind;
      limit?: number;
      exactUnbranded?: true;
      /** Exact package producer evidence is applied before each result limit. */
      packagedManufacturer?: string;
    },
  ): Promise<NutritionReferenceFood[]>;
};

const KIND_BY_CODE = new Map<number, NutritionReferenceKind>(
  (Object.keys(NUTRITION_REFERENCE_KINDS) as NutritionReferenceKind[]).map(
    kind => [NUTRITION_REFERENCE_KINDS[kind], kind],
  ),
);
const INDEX_MODES: readonly NutritionReferenceIndexMode[] = [
  'none',
  'trigram',
  'bigram',
];

function text(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

/** Stored integer hundredths back to the source unit; SQL NULL stays null. */
function nutrient(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value)
    ? value / 100
    : null;
}

function isoDate(value: unknown): string | null {
  if (typeof value !== 'number' || !Number.isInteger(value)) return null;
  const digits = String(value);
  return digits.length === 8
    ? `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6)}`
    : null;
}

/** Maps one search row to a food; exported for tests. */
export function nutritionReferenceFoodFromRow(
  row: Record<string, unknown>,
  dataVersion: string,
): NutritionReferenceFood {
  const kind = KIND_BY_CODE.get(Number(row.kind));
  const match = MATCH_TIERS[Number(row.tier)];
  if (
    !kind ||
    !match ||
    typeof row.code !== 'string' ||
    typeof row.name !== 'string'
  ) {
    throw new Error(
      'The nutrition reference database returned an unexpected row.',
    );
  }
  const nutrients = Object.fromEntries(
    NUTRITION_REFERENCE_NUTRIENT_KEYS.map(key => [
      key,
      nutrient(row[NUTRIENT_COLUMNS[key]]),
    ]),
  ) as NutritionReferenceNutrients;
  return {
    code: row.code,
    dataVersion,
    kind,
    name: row.name,
    representativeName: text(row.representative),
    category: text(row.category),
    manufacturer: text(row.manufacturer),
    sourceName: text(row.source),
    nutrientBasis: text(row.nutrient_basis),
    servingReference: text(row.serving_reference),
    foodWeight: text(row.food_weight),
    nutrients,
    createdOn: isoDate(row.created_on),
    match,
  };
}

/**
 * Reads the bundled file's metadata once and returns a search bound to it. Rejects a file whose schema version
 * this app does not understand instead of reading columns it may not have.
 */
export async function createNutritionReferenceSearch(
  executor: NutritionReferenceExecutor,
): Promise<NutritionReferenceSearch> {
  const { rows } = await executor.execute('SELECT key, value FROM metadata');
  const metadata = new Map(
    rows.map(row => [String(row.key), String(row.value)]),
  );
  if (
    Number(metadata.get('schemaVersion')) !== NUTRITION_REFERENCE_SCHEMA_VERSION
  ) {
    throw new Error(
      'The bundled nutrition reference database has an unsupported schema version.',
    );
  }
  const dataVersion = metadata.get('dataVersion');
  const indexMode = metadata.get('indexMode') as
    NutritionReferenceIndexMode | undefined;
  if (!dataVersion || !indexMode || !INDEX_MODES.includes(indexMode)) {
    throw new Error(
      'The bundled nutrition reference database is missing its version metadata.',
    );
  }
  return {
    dataVersion,
    indexMode,
    ...(metadata.get('manualKindIndexes') === '1'
      ? { manualKindIndexes: true as const }
      : {}),
    async readOrigin(code, version) {
      if (version !== dataVersion) return null;
      const { rows: origins } = await executor.execute(
        'SELECT DISTINCT source.text AS source FROM food LEFT JOIN label source ON source.id = food.source_id WHERE food.code = ? LIMIT 2',
        [code],
      );
      return origins.length === 1 ? text(origins[0]?.source) : null;
    },
    async search(input, options = {}) {
      const query = buildNutritionReferenceSearch(input, {
        indexMode,
        ...options,
      });
      if (!query) return [];
      const result = await executor.execute(query.sql, query.parameters);
      return result.rows.map(row =>
        nutritionReferenceFoodFromRow(row, dataVersion),
      );
    },
  };
}
