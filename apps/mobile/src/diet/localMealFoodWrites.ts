import { MEAL_LIMITS, type CustomFood, type MealMenuItem } from '@orot/domain';
import {
  deleteCustomFood,
  readCustomFood,
  readMeal,
  touchCustomFood,
  updateMeal,
  writeCustomFood,
} from '@orot/storage';
import { fillSecureRandomBytes } from '../storage/canonicalDatabaseKeys';
import { openLocalAgentMemoryDatabase } from '../storage/secureDatabase';
import {
  canLinkMealFoodNutrition,
  hasLinkableMealFoodNutrition,
} from './mealFoodSnapshot';

export type MealFoodDestination = {
  index: number;
  previous: MealMenuItem;
  linkNutrition?: true;
} | null;

export function newCustomFoodId(): string {
  const bytes = new Uint8Array(16);
  fillSecureRandomBytes(bytes);
  bytes[6] = 0x40 + (bytes[6]! % 16);
  bytes[8] = 0x80 + (bytes[8]! % 64);
  const hex = Array.from(bytes, byte =>
    byte.toString(16).padStart(2, '0'),
  ).join('');
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20),
  ].join('-');
}

/** Save the snapshot, personal food and recency as one write, against the actual current meal. */
export async function saveMealFood(
  mealId: string,
  snapshot: MealMenuItem,
  destination: MealFoodDestination,
  saveCustom?: { food: CustomFood; replaceId?: string },
) {
  const database = await openLocalAgentMemoryDatabase();
  await database.transaction(async transaction => {
    const current = await readMeal(transaction, mealId);
    if (!current) throw new Error('The meal is no longer available.');
    const menuItems = [...current.meal.menuItems];
    if (destination) {
      // An edit sheet must not replace a different food after a simultaneous menu change.
      if (
        JSON.stringify(menuItems[destination.index]) !==
        JSON.stringify(destination.previous)
      ) {
        throw new Error('The meal food changed while it was open.');
      }
    } else if (menuItems.length >= MEAL_LIMITS.menuItemsPerMeal) {
      throw new Error('The meal food limit has been reached.');
    }

    if (destination?.linkNutrition) {
      const previous = menuItems[destination.index]!;
      if (
        saveCustom ||
        !canLinkMealFoodNutrition(previous) ||
        !hasLinkableMealFoodNutrition(snapshot)
      )
        throw new Error('The selected menu cannot be linked to a food.');
      // Choice supplies only the source serving and nutrition; amount and
      // sharing belong to the saved row, rather than to the search result.
      const {
        name,
        nameSource,
        portion,
        sharePeople,
        shareTotal,
        enteredQuantity,
      } = previous;
      snapshot = {
        ...snapshot,
        name,
        nameSource,
        portion,
        sharePeople,
        shareTotal,
        ...(enteredQuantity ? { enteredQuantity } : {}),
      };
    }
    const now = new Date().toISOString();
    if (saveCustom) {
      const existing = saveCustom.replaceId
        ? await readCustomFood(transaction, saveCustom.replaceId)
        : null;
      if (saveCustom.replaceId && !existing)
        throw new Error('The personal food is no longer available.');
      const food = {
        ...saveCustom.food,
        id: existing?.id ?? saveCustom.food.id,
        createdAt: existing?.createdAt ?? saveCustom.food.createdAt,
        lastUsedAt: now,
      };
      await writeCustomFood(transaction, food, existing ? 'update' : 'create');
      snapshot = { ...snapshot, foodRef: { kind: 'custom_food', id: food.id } };
    } else if (
      (!destination || destination.linkNutrition) &&
      snapshot.foodRef?.kind === 'custom_food'
    ) {
      await touchCustomFood(transaction, snapshot.foodRef.id, now);
    }

    if (destination) menuItems[destination.index] = snapshot;
    else menuItems.push(snapshot);
    await updateMeal(transaction, {
      ...current.meal,
      menuItems,
      updatedAt: now,
    });
  });
}

/** Editing or deleting a personal food never rewrites a saved meal snapshot. */
export async function changePersonalFood(
  food: CustomFood,
  operation: 'update' | 'remove',
) {
  const database = await openLocalAgentMemoryDatabase();
  await database.transaction(async transaction => {
    if (operation === 'remove') await deleteCustomFood(transaction, food.id);
    else await writeCustomFood(transaction, food, 'update');
  });
}
