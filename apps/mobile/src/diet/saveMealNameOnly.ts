import type { MealEntry } from '@orot/domain';
import { t } from '../i18n';
import { addMenuName } from './mealEdits';
import { menuErrorMessage } from './MealMenuEditor';

/** Keep the detail route's exact existing name edit and save owner. */
export function saveMealNameOnly(
  name: string,
  meal: MealEntry,
  onSave: (meal: MealEntry) => Promise<boolean>,
  write: (
    action: () => Promise<void | false>,
    finish: () => void,
  ) => Promise<void>,
  setError: (error: string) => void,
  close: () => void,
) {
  const next = addMenuName(meal, name, new Date().toISOString());
  if (typeof next === 'string') {
    setError(menuErrorMessage(next));
    return;
  }
  write(async () => {
    if (await onSave(next)) return;
    setError(t('diet.error.saveFailed'));
    return false;
  }, close).catch(() => undefined);
}
