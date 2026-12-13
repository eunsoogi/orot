import type { CustomFood, MealMenuItem } from '@orot/domain';
import { CustomFoodDuplicateError, CustomFoodLimitError } from '@orot/storage';
import { useRef, useState } from 'react';
import { Alert } from 'react-native';
import { t } from '../i18n';
import type { MealFoodDestination } from './localMealFoodWrites';

function confirm(
  title: string,
  detail?: string,
  destructive = false,
): Promise<boolean> {
  return new Promise(resolve =>
    Alert.alert(
      title,
      detail,
      [
        {
          text: t('diet.cancel'),
          style: 'cancel',
          onPress: () => resolve(false),
        },
        {
          text: t(destructive ? 'diet.food.removeCustom' : 'diet.food.save'),
          style: destructive ? 'destructive' : 'default',
          onPress: () => resolve(true),
        },
      ],
      { cancelable: false },
    ),
  );
}

/** Owns one write at a time while the meal editor stays available for correction or retry. */
export function useMealFoodSave({
  mealId,
  close,
  reopenSearch,
  onChanged,
}: {
  mealId: string;
  close(): void;
  reopenSearch(): void;
  onChanged(): void;
}) {
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const pending = useRef(false);

  async function write(
    action: () => Promise<void | false>,
    onSuccess: () => void,
  ) {
    if (pending.current) return;
    pending.current = true;
    setSaving(true);
    setError(null);
    try {
      if ((await action()) !== false) onSuccess();
    } catch (caught) {
      setError(
        t(
          caught instanceof CustomFoodLimitError
            ? 'diet.food.customLimit'
            : 'diet.error.saveFailed',
        ),
      );
    } finally {
      pending.current = false;
      setSaving(false);
    }
  }

  function persist(
    item: MealMenuItem,
    destination: MealFoodDestination,
    custom?: CustomFood,
  ) {
    return write(
      async () => {
        const { saveMealFood } =
          require('./localMealFoodWrites') as typeof import('./localMealFoodWrites');
        try {
          await saveMealFood(
            mealId,
            item,
            destination,
            custom && { food: custom },
          );
        } catch (caught) {
          if (!custom || !(caught instanceof CustomFoodDuplicateError))
            throw caught;
          if (!(await confirm(t('diet.food.replaceCustom')))) return false;
          await saveMealFood(mealId, item, destination, {
            food: custom,
            replaceId: caught.existingId,
          });
        }
      },
      () => {
        onChanged();
        close();
      },
    );
  }

  function manage(food: CustomFood, operation: 'update' | 'remove') {
    return write(async () => {
      if (
        operation === 'remove' &&
        !(await confirm(
          t('diet.food.removeCustom'),
          t('diet.food.removeCustomMessage'),
          true,
        ))
      )
        return false;
      const { changePersonalFood } =
        require('./localMealFoodWrites') as typeof import('./localMealFoodWrites');
      await changePersonalFood(food, operation);
    }, reopenSearch);
  }

  return { error, setError, saving, pending, persist, manage, write };
}
