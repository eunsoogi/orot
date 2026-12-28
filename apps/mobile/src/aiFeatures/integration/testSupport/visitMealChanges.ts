import { markMealDeleted, updateMeal, type SqlDatabase } from '@orot/storage';
import { food } from '../../../../../../packages/storage/__tests__/mealStorageSupport';
import { deletionMarkTables, markDeleted } from './deletionMarks';

type MealEntry = Parameters<typeof updateMeal>[1];
const mealId = 'lunch-1';

/** Edits the cited synthetic meal the way the meal editor stores it. */
async function edit(database: SqlDatabase, patch: Partial<MealEntry>) {
  const { rows } = await database.execute(
    'SELECT payload_json FROM meal_entries WHERE id = ?',
    [mealId],
  );
  const meal = JSON.parse(String(rows[0]!.payload_json)) as MealEntry;
  await updateMeal(database, { ...meal, ...patch });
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
  edit(database, mealEdits[name].patch as Partial<MealEntry>);

/** Every way in which the cited meal is no longer kept. */
export const mealDeletions: Record<
  string,
  (database: SqlDatabase) => Promise<unknown>
> = {
  deleted: database =>
    database.execute('DELETE FROM meal_entries WHERE id = ?', [mealId]),
  'soft-deleted': database =>
    markMealDeleted(database, mealId, '2026-12-07T14:00:00.000Z'),
  ...Object.fromEntries(
    deletionMarkTables.map(table => [
      `marked in ${table}`,
      (database: SqlDatabase) => markDeleted(database, table, mealId),
    ]),
  ),
};
