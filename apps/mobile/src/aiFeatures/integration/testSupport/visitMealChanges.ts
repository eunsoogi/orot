import {
  insertMeal,
  deleteMealRows,
  updateMeal,
  type SqlDatabase,
} from '@orot/storage';
import {
  food,
  photo,
} from '../../../../../../packages/storage/__tests__/mealStorageSupport';
import { deletionMarkTables, markDeleted } from './deletionMarks';

type MealEntry = Parameters<typeof updateMeal>[1];
const mealId = 'lunch-1';

type Prepare = (this: unknown, sql: string) => unknown;
const { DatabaseSync } = require('node:sqlite') as {
  DatabaseSync: { prototype: { prepare: Prepare } };
};

async function storedMeal(database: SqlDatabase, id: string) {
  const { rows } = await database.execute(
    'SELECT payload_json FROM meal_entries WHERE id = ?',
    [id],
  );
  return JSON.parse(String(rows[0]!.payload_json)) as MealEntry;
}

/** Edits a synthetic meal the way the meal editor stores it. */
export async function editStoredMeal(
  database: SqlDatabase,
  patch: Partial<MealEntry>,
  id = mealId,
) {
  await updateMeal(database, { ...(await storedMeal(database, id)), ...patch });
}

/** Adds other meals at the instant of the cited one. Their IDs sort before it,
 * so a read that does not look for the ID meets them first. */
export async function addMealsAtSameInstant(
  database: SqlDatabase,
  count: number,
  id = mealId,
) {
  const cited = await storedMeal(database, id);
  for (let index = 0; index < count; index += 1) {
    const other = `a-${index}`;
    await insertMeal(
      database,
      { ...cited, id: other, menuItems: [food({ name: 'Another meal' })] },
      [photo(other, 0, `sha256:${String(index).padStart(64, '0')}`)],
    );
  }
}

/** The statements that open a kept meal, once the database is open. */
export const keptMealReads = {
  'whether it is kept': /^\s*SELECT 1 FROM meal_entries m\b/u,
  'its facts':
    /FROM meal_entries m WHERE m\.id = \? AND m\.deleted_at IS NULL$/u,
};
export type KeptMealRead = keyof typeof keptMealReads;

/** Fails that statement until the returned call. */
export function failKeptMealRead(read: KeptMealRead) {
  const { prepare } = DatabaseSync.prototype;
  DatabaseSync.prototype.prepare = function (sql) {
    if (keptMealReads[read].test(sql)) throw new Error('SQLITE_IOERR');
    return prepare.call(this, sql);
  };
  return () => {
    DatabaseSync.prototype.prepare = prepare;
  };
}

/** Each kind of edit with the lines that the source screen then shows. */
export const mealEdits = {
  time: {
    patch: { occurredAt: '2026-12-06T10:00:00.000Z' },
    lines: [
      '김치찌개',
      '식사 시간',
      '2026. 12. 6. (일) PM 7:00',
      '끼니',
      '점심',
    ],
  },
  'UTC offset': {
    patch: { utcOffsetMinutes: 480 },
    lines: [
      '김치찌개',
      '식사 시간',
      '2026. 12. 7. (월) AM 11:34',
      '끼니',
      '점심',
    ],
  },
  slot: {
    patch: { slot: 'snack' },
    lines: [
      '김치찌개',
      '식사 시간',
      '2026. 12. 7. (월) PM 12:34',
      '끼니',
      '간식',
    ],
  },
  'menu name': {
    patch: { menuItems: [food({ name: '비빔밥' })] },
    lines: [
      '비빔밥',
      '식사 시간',
      '2026. 12. 7. (월) PM 12:34',
      '끼니',
      '점심',
    ],
  },
  'nutrition only': {
    patch: { menuItems: [food({ portion: 2 })] },
    lines: [
      '김치찌개',
      '식사 시간',
      '2026. 12. 7. (월) PM 12:34',
      '끼니',
      '점심',
    ],
  },
  // No line and no empty row stands in for the names.
  'last menu name removed': {
    patch: { menuItems: [] },
    lines: ['식사 시간', '2026. 12. 7. (월) PM 12:34', '끼니', '점심'],
  },
} as const satisfies Record<
  string,
  { readonly patch: Partial<MealEntry>; readonly lines: readonly string[] }
>;
export type MealEdit = keyof typeof mealEdits;
export const mealEditNames = Object.keys(mealEdits) as MealEdit[];
export const editMeal = (database: SqlDatabase, name: MealEdit) =>
  editStoredMeal(database, mealEdits[name].patch as Partial<MealEntry>);

/** Every way in which the cited meal is no longer kept. */
export const mealDeletions: Record<
  string,
  (database: SqlDatabase, id?: string) => Promise<unknown>
> = {
  deleted: (database, id = mealId) =>
    database.transaction(async transaction => {
      await deleteMealRows(transaction, [id]);
    }),
  'legacy-marked': (database, id = mealId) =>
    database.execute('UPDATE meal_entries SET deleted_at = ? WHERE id = ?', [
      '2026-12-07T14:00:00.000Z',
      id,
    ]),
  ...Object.fromEntries(
    deletionMarkTables.map(table => [
      `marked in ${table}`,
      (database: SqlDatabase, id = mealId) => markDeleted(database, table, id),
    ]),
  ),
};
