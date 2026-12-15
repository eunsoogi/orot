import { z } from 'zod';
import { RecordIdSchema, TimestampSchema } from './common';
import {
  MEAL_NUTRIENT_KEYS,
  MealNutrientValuesSchema,
  MealNutritionSourceSchema,
} from './mealNutrients';

/**
 * Meal records. A meal is the unit people log: one to five photos, a time,
 * a meal slot, food items and an optional party size. The meal payload holds
 * only the text summary that later AI features may quote; photo files and
 * their identifiers live in separate photo rows so they never enter that
 * summary or its change fingerprint.
 */
export const MEAL_SLOTS = ['breakfast', 'lunch', 'snack', 'dinner', 'lateNight'] as const;
export const MealSlotSchema = z.enum(MEAL_SLOTS);
export type MealSlot = z.infer<typeof MealSlotSchema>;

/** Photo time sources in priority order; `manual` exists only on a meal. */
export const MealPhotoTimeSourceSchema = z.enum(['camera', 'exif', 'asset', 'imported']);
export const MealTimeSourceSchema = z.enum(['camera', 'exif', 'asset', 'imported', 'manual']);
export type MealPhotoTimeSource = z.infer<typeof MealPhotoTimeSourceSchema>;
export type MealTimeSource = z.infer<typeof MealTimeSourceSchema>;

/** Offsets from UTC in minutes, covering every real zone (UTC-12:00 to UTC+14:00). */
export const UtcOffsetMinutesSchema = z.number().int().min(-720).max(840);

export const MEAL_LIMITS = {
  photosPerMeal: 5,
  menuItemsPerMeal: 12,
  menuNameLength: 60,
  partySizeMaximum: 20,
  portionMinimum: 0.1,
  portionMaximum: 20,
  customFoodMaximum: 2_000,
} as const;

const twoDecimals = (value: number) => Math.abs(value * 100 - Math.round(value * 100)) < 1e-6;

const MealFoodReferenceSchema = z.discriminatedUnion('kind', [
  // Public data rows are identified by their food code and the bundled data version.
  z.strictObject({
    kind: z.literal('official_db'),
    code: z.string().trim().min(1).max(64),
    dataVersion: z.string().regex(/^kr-food-\d{4}-\d{2}-\d{2}$/),
  }),
  z.strictObject({ kind: z.literal('custom_food'), id: RecordIdSchema }),
]);

/**
 * One food on a meal. Nutrients are a copy (snapshot) of one serving taken
 * when the food was added, so later data updates never change past meals.
 * `portion` is how many servings this person ate; party size never changes it.
 * `enteredQuantity` is the chosen total amount/unit, before sharing, not a nutrient basis.
 */
export const MealMenuItemSchema = z
  .strictObject({
    name: z.string().trim().min(1).max(MEAL_LIMITS.menuNameLength),
    nameSource: z.enum(['ai', 'manual']),
    nutritionSource: MealNutritionSourceSchema.nullable(),
    foodRef: MealFoodReferenceSchema.nullable(),
    servingLabel: z.string().trim().min(1).max(30),
    servingAmount: z.number().finite().positive().max(100_000).nullable(),
    servingUnit: z.enum(['g', 'ml']).nullable(),
    nutrientsPerServing: MealNutrientValuesSchema,
    portion: z
      .number()
      .min(MEAL_LIMITS.portionMinimum)
      .max(MEAL_LIMITS.portionMaximum)
      .refine(twoDecimals, 'Portions keep at most two decimal places.'),
    enteredQuantity: z
      .strictObject({
        value: z.number().finite().positive(),
        unit: z.enum(['servings', 'g', 'ml']),
      })
      .optional(),
    shareTotal: z.number().finite().positive().max(100).nullable(),
    sharePeople: z.number().int().min(1).max(MEAL_LIMITS.partySizeMaximum).nullable(),
  })
  .superRefine((item, context) => {
    const anyValue = MEAL_NUTRIENT_KEYS.some((key) => item.nutrientsPerServing[key] !== null);
    if (item.nutritionSource === null && (anyValue || item.foodRef !== null))
      context.addIssue({
        code: 'custom',
        path: ['nutritionSource'],
        message: 'A food without a nutrition source keeps every nutrient unknown.',
      });
    if (item.nutritionSource === 'official_db' && item.foodRef?.kind !== 'official_db')
      context.addIssue({
        code: 'custom',
        path: ['foodRef'],
        message: 'Public data values must keep their food code and data version.',
      });
    if ((item.servingAmount === null) !== (item.servingUnit === null))
      context.addIssue({
        code: 'custom',
        path: ['servingUnit'],
        message: 'A serving amount and its unit are recorded together.',
      });
    if ((item.shareTotal === null) !== (item.sharePeople === null))
      context.addIssue({
        code: 'custom',
        path: ['sharePeople'],
        message: 'A shared portion records both the total amount and the people.',
      });
  });
export type MealMenuItem = z.infer<typeof MealMenuItemSchema>;

/** The stored meal summary. `occurredAt` is a UTC instant; the local day and
 * slot always use the offset captured with the meal, not the device's zone now. */
export const MealEntrySchema = z.strictObject({
  id: RecordIdSchema,
  occurredAt: TimestampSchema,
  utcOffsetMinutes: UtcOffsetMinutesSchema,
  timeSource: MealTimeSourceSchema,
  detectedAt: TimestampSchema.nullable(),
  slot: MealSlotSchema,
  slotSource: z.enum(['auto', 'manual']),
  menuItems: z.array(MealMenuItemSchema).max(MEAL_LIMITS.menuItemsPerMeal),
  partySize: z.number().int().min(1).max(MEAL_LIMITS.partySizeMaximum).nullable(),
  createdAt: TimestampSchema,
  updatedAt: TimestampSchema,
});
export type MealEntry = z.infer<typeof MealEntrySchema>;

/** The last AI menu lookup state. Kept beside, not inside, the meal summary. */
export const MealMenuRecognitionSchema = z.discriminatedUnion('status', [
  z.strictObject({ status: z.literal('running'), startedAt: TimestampSchema }),
  z.strictObject({ status: z.literal('complete'), finishedAt: TimestampSchema }),
  z.strictObject({
    status: z.literal('failed'),
    finishedAt: TimestampSchema,
    reason: z.enum(['offline', 'auth', 'quota', 'not_found', 'invalid_response', 'timeout']),
  }),
]);
export type MealMenuRecognition = z.infer<typeof MealMenuRecognitionSchema>;

export const MealPhotoContentHashSchema = z.string().regex(/^sha256:[0-9a-f]{64}$/);

/** A stored photo. Its id names the protected files; location is never stored. */
export const MealPhotoSchema = z.strictObject({
  id: z.uuid(),
  mealId: RecordIdSchema,
  order: z
    .number()
    .int()
    .min(0)
    .max(MEAL_LIMITS.photosPerMeal - 1),
  capturedAt: TimestampSchema,
  utcOffsetMinutes: UtcOffsetMinutesSchema,
  timeSource: MealPhotoTimeSourceSchema,
  contentHash: MealPhotoContentHashSchema,
  assetLocalId: z.string().trim().min(1).max(256).nullable(),
  width: z.number().int().positive().max(2048),
  height: z.number().int().positive().max(2048),
});
export type MealPhoto = z.infer<typeof MealPhotoSchema>;

/** A food the person created or accepted from an AI estimate. */
export const CustomFoodSchema = z
  .strictObject({
    id: RecordIdSchema,
    name: z.string().trim().min(1).max(MEAL_LIMITS.menuNameLength),
    servingLabel: z.string().trim().min(1).max(30),
    servingAmount: z.number().finite().positive().max(100_000).nullable(),
    servingUnit: z.enum(['g', 'ml']).nullable(),
    nutrients: MealNutrientValuesSchema,
    source: z.enum(['ai_estimated', 'user_custom']),
    estimatedBy: z
      .strictObject({
        recipient: z.string().trim().min(1).max(80),
        model: z.string().trim().min(1).max(120),
      })
      .nullable(),
    createdAt: TimestampSchema,
    updatedAt: TimestampSchema,
    lastUsedAt: TimestampSchema.nullable(),
  })
  .superRefine((food, context) => {
    if ((food.source === 'ai_estimated') !== (food.estimatedBy !== null))
      context.addIssue({
        code: 'custom',
        path: ['estimatedBy'],
        message: 'Only AI estimates record the recipient and model that produced them.',
      });
    if ((food.servingAmount === null) !== (food.servingUnit === null))
      context.addIssue({
        code: 'custom',
        path: ['servingUnit'],
        message: 'A serving amount and its unit are recorded together.',
      });
  });
export type CustomFood = z.infer<typeof CustomFoodSchema>;

const INVISIBLE_MARKS = /[\u200b-\u200f\u2060\ufeff]/g;
const BRACKETED_DESCRIPTION = /\([^()]*\)|\[[^[\]]*\]|\{[^{}]*\}/g;
const NON_SEARCH_CHARACTERS = /[^\p{L}\p{N}]/gu;

/**
 * Comparison key for food names, by the same rules as the bundled nutrition
 * reference search: compatibility forms unified, invisible marks dropped,
 * bracketed descriptions (also nested) ignored, letters lower-cased, and every
 * character that is neither a letter nor a digit removed. So
 * "돼지고기 김치찌개(국)" and "돼지고기-김치찌개" compare equal. A name that is
 * only a description keeps its words; an empty key means nothing searchable.
 */
export function normalizeFoodName(name: string): string {
  const visible = name.normalize('NFKC').replace(INVISIBLE_MARKS, '');
  let text = visible;
  for (let previous = ''; previous !== text;) {
    previous = text;
    text = text.replace(BRACKETED_DESCRIPTION, ' ');
  }
  const compact = (value: string) => value.toLowerCase().replace(NON_SEARCH_CHARACTERS, '');
  return compact(text) || compact(visible);
}

/** Same name and same serving identify a duplicate custom food. */
export function customFoodServingKey(
  food: Pick<CustomFood, 'servingLabel' | 'servingAmount' | 'servingUnit'>,
) {
  return [
    normalizeFoodName(food.servingLabel),
    food.servingAmount ?? '',
    food.servingUnit ?? '',
  ].join('|');
}
