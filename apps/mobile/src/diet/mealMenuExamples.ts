import {
  MealMenuItemSchema,
  MealPhotoContentHashSchema,
  type MealMenuItem,
} from '@orot/domain';
import type { SqlExecutor, StoredMeal } from '@orot/storage';
import { mealPhotoNative } from './mealPhotoNative';
import type { ResolveMealMenuCatalog } from './mealMenuCatalog';
import { menuNameKey } from './mealMenuRecognitionResponse';

const MAX_EXAMPLES = 12;
const MAX_RECENT_MEALS = 80;
// Vision image feature-print revision 2 only. These conservative cutoffs favor
// no hint over auto-learning visually similar but differently labeled meals.
const NEAR = 0.16;
const CONFLICT = NEAR + 0.08;

export type MenuExampleReference = Extract<
  NonNullable<MealMenuItem['foodRef']>,
  { kind: 'official_db' }
>;
export const sameExampleReference = (
  left: MealMenuItem['foodRef'] | undefined,
  right: MenuExampleReference,
) =>
  left?.kind === 'official_db' &&
  left.code === right.code &&
  left.dataVersion === right.dataVersion;

type Example = {
  readonly photoId: string;
  readonly hash: string;
  readonly name: string;
  readonly reference: MenuExampleReference;
};
export type MealMenuExample = {
  readonly target: { id: string; hash: string };
  readonly snapshot: readonly Example[];
  readonly name: string;
  readonly reference: MenuExampleReference;
};

export const exampleTarget = (meal: StoredMeal) => {
  const photo = meal.photos[0];
  return !meal.deletedAt &&
    photo &&
    meal.photos.length === 1 &&
    meal.meal.menuItems.length === 0
    ? { id: photo.id, hash: photo.contentHash }
    : null;
};

/** Read current approved examples from the existing protected meals, never an index
 * that could keep a deleted photo or a corrected AI label in the training set. */
export async function readMealMenuExamples(
  db: SqlExecutor,
  mealId: string,
  queryHash: string,
): Promise<readonly Example[]> {
  const result = await db.execute(
    `SELECT p.id, p.content_hash, json_extract(m.payload_json, '$.menuItems[0]') AS menu
    FROM (
      SELECT id, payload_json, local_date, effective_at
      FROM meal_entries
      WHERE deleted_at IS NULL AND id <> ?
      ORDER BY local_date DESC, effective_at DESC, id DESC LIMIT ?
    ) m
    JOIN meal_photos p ON p.meal_id = m.id AND p.ordinal = 0
    WHERE p.content_hash <> ?
      AND json_array_length(m.payload_json, '$.menuItems') = 1
      AND json_extract(m.payload_json, '$.menuItems[0].nameSource') = 'manual'
      AND json_extract(m.payload_json, '$.menuItems[0].foodRef.kind') = 'official_db'
      AND NOT EXISTS (SELECT 1 FROM meal_photos other WHERE other.meal_id = m.id AND other.id <> p.id)
    ORDER BY m.local_date DESC, m.effective_at DESC, m.id DESC LIMIT ?`,
    [mealId, MAX_RECENT_MEALS, queryHash, MAX_EXAMPLES],
  );
  return result.rows.flatMap(row => {
    if (typeof row.id !== 'string' || typeof row.menu !== 'string') return [];
    const hash = MealPhotoContentHashSchema.safeParse(row.content_hash);
    const item = MealMenuItemSchema.safeParse(JSON.parse(row.menu) as unknown);
    if (
      !hash.success ||
      !item.success ||
      item.data.nameSource !== 'manual' ||
      item.data.foodRef?.kind !== 'official_db'
    )
      return [];
    return [
      {
        photoId: row.id,
        hash: hash.data,
        name: item.data.name,
        reference: item.data.foodRef,
      },
    ];
  });
}

export async function matchMealMenuExample(
  meal: StoredMeal,
  snapshot: readonly Example[],
  current: () => boolean,
  resolveCatalog: ResolveMealMenuCatalog,
): Promise<MealMenuExample | undefined> {
  const target = exampleTarget(meal);
  if (!target || snapshot.length < 2 || !current()) return;
  const native = mealPhotoNative();
  if (!native.matchMealPhotoExamples) return;
  const groupKey = ({ name, reference }: Example) =>
    JSON.stringify([name, reference.code, reference.dataVersion]);
  const originals = new Map<string, Set<string>>();
  for (const example of snapshot) {
    const key = groupKey(example);
    const hashes = originals.get(key) ?? new Set<string>();
    hashes.add(example.hash);
    originals.set(key, hashes);
  }
  const candidates = snapshot.filter(
    example => (originals.get(groupKey(example))?.size ?? 0) >= 2,
  );
  if (candidates.length < 2) return;
  // A display alias can retain old nutrition after a rename. Only exact
  // catalog identities can vote, with one query per corroborated name.
  const catalog = await resolveCatalog(
    [...new Set(candidates.map(example => example.name))],
    current,
    undefined,
    undefined,
    'canonical-only',
  );
  if (!current()) return;
  const voters = new Set(
    candidates
      .filter(example => {
        const canonical = catalog.get(menuNameKey(example.name));
        return (
          canonical?.name === example.name &&
          sameExampleReference(canonical.foodRef, example.reference)
        );
      })
      .map(example => example.photoId),
  );
  if (voters.size < 2) return;
  // Unverified labels never vote, but a close different identity still vetoes
  // a learned guess. Reprove this entire snapshot before publishing.
  const ids = new Map(snapshot.map(example => [example.photoId, example]));
  const matches = await native.matchMealPhotoExamples(target.id, [
    ...ids.keys(),
  ]);
  if (!current() || !Array.isArray(matches) || matches.length > ids.size)
    return;
  const seen = new Set<string>();
  const nearby: { example: Example; distance: number }[] = [];
  for (const match of matches) {
    const example = match && ids.get(match.id);
    if (
      !example ||
      !Number.isFinite(match.distance) ||
      match.distance < 0 ||
      seen.has(match.id)
    )
      return;
    seen.add(match.id);
    if (match.distance <= CONFLICT)
      nearby.push({ example, distance: match.distance });
  }
  const votes = nearby.filter(
    match => match.distance <= NEAR && voters.has(match.example.photoId),
  );
  const nearest = votes[0]?.example;
  if (
    !nearest ||
    nearby.some(
      ({ example }) =>
        !sameExampleReference(example.reference, nearest.reference),
    )
  )
    return;
  if (new Set(votes.map(match => match.example.hash)).size < 2) return;
  return { target, snapshot, name: nearest.name, reference: nearest.reference };
}

/** Called in the same transaction that will publish the learned suggestion. */
export async function mealMenuExampleIsCurrent(
  db: SqlExecutor,
  meal: StoredMeal,
  evidence: MealMenuExample,
): Promise<boolean> {
  const target = exampleTarget(meal);
  if (target?.id !== evidence.target.id || target.hash !== evidence.target.hash)
    return false;
  const current = await readMealMenuExamples(db, meal.meal.id, target.hash);
  return JSON.stringify(current) === JSON.stringify(evidence.snapshot);
}
