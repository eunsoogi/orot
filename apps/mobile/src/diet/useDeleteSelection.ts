import { t } from '../i18n';
import { useState, useRef } from 'react';
import { Alert } from 'react-native';
import { useDietRepository, useDietSession } from './dietSession';
import { startMealUndo } from './dietUndo';
import type { MealExportChoice } from './mealPhotoExport';

// Capture exactly the meals named in the confirmation and share one undo deadline.
export function useDeleteSelection(
  choices: readonly MealExportChoice[],
  end: () => void,
  active: () => boolean,
) {
  const [, session] = useDietSession();
  const repository = useDietRepository();
  const [busy, setBusy] = useState(false);
  const locked = useRef(false);
  async function remove() {
    if (locked.current || !choices.length || !active()) return;
    locked.current = true;
    setBusy(true);
    const ids = choices.map(c => c.stored.meal.id);
    const deleted: string[] = [];
    try {
      const approved = await new Promise<boolean>(resolve =>
        Alert.alert(
          t('diet.selection.confirm', { count: ids.length }),
          t('diet.selection.warning'),
          [
            {
              text: t('diet.cancel'),
              style: 'cancel',
              onPress: () => resolve(false),
            },
            {
              text: t('diet.detail.deleteAction'),
              style: 'destructive',
              onPress: () => resolve(true),
            },
          ],
          { cancelable: true, onDismiss: () => resolve(false) },
        ),
      );
      if (!approved || !active()) return;
      const now = new Date().toISOString();
      for (const id of ids) {
        try {
          await repository.deleteMeal(id, now);
          deleted.push(id);
        } catch {
          // A native file move can fail after the row was marked. Restore that row too.
          await repository.undoDelete(id).catch(() => undefined);
          break;
        }
      }
      if (deleted.length)
        startMealUndo(session, repository, deleted[0]!, {}, deleted);
      if (deleted.length !== ids.length)
        session.changed({ homeNotice: t('diet.selection.failed') });
      end();
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }
  return { busy, remove };
}
