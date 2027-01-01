import { useLayoutEffect, useRef, useState } from 'react';
import { subscribeToAppStateChanges } from '../appEntry/appForeground';
import { t } from '../i18n';
import type { DietNoticeContent } from './DietNotice';
import { confirmSelectedMealDeletion } from './dietPrompts';
import type { DietRepository } from './dietRepository';
import type { DietSession, DietSessionState } from './dietSession';
import type { MealExportChoice } from './mealPhotoExport';

export interface SelectedMealDeletionContext {
  readonly repository: DietRepository;
  readonly session: DietSession;
  readonly current: () => boolean;
}

/** Date and revision are frozen when the action is rendered; a late confirmation
 * never adopts a successor current selection after a date or data change. */
export function selectedMealDeletionContext(
  repository: DietRepository,
  session: DietSession,
  snapshot: DietSessionState,
  ownerCurrent: () => boolean,
): SelectedMealDeletionContext {
  return {
    repository,
    session,
    current: () => {
      const live = session.getState();
      return (
        ownerCurrent() &&
        live.date === snapshot.date &&
        live.revision === snapshot.revision
      );
    },
  };
}

/** Confirmation locks other selection actions, but never replaces the exact, live
 * selection and repository proof at the write's commit boundary. */
export function useDietSelectedMealDeletion(
  context: SelectedMealDeletionContext | undefined,
  notify: (notice: DietNoticeContent | null) => void,
  endSelection: (queueAfterNotice?: boolean, silent?: boolean) => void,
) {
  const pending = useRef(false);
  const latest = useRef(context);
  const inspect = useRef<() => void>(undefined);
  latest.current = context;
  useLayoutEffect(() => inspect.current?.());
  const [busy, setBusy] = useState(false);
  async function run(
    meals: readonly MealExportChoice[],
    selectionCurrent: () => boolean,
  ) {
    if (!context) return;
    let retired = false;
    const live = () =>
      context.current() &&
      latest.current?.session === context.session &&
      latest.current.repository === context.repository &&
      latest.current.current() &&
      selectionCurrent();
    const current = () => !retired && live();
    if (pending.current || !meals.length || !current()) return;
    const observe = () => {
      if (!live()) retired = true;
    };
    inspect.current = observe;
    const stop = context.session.subscribe(observe);
    const foreground = subscribeToAppStateChanges(phase => {
      if (phase !== 'active') retired = true;
    });
    pending.current = true;
    setBusy(true);
    try {
      if (!(await confirmSelectedMealDeletion(meals.length)) || !current())
        return;
      const deleted = await context.repository.deleteSelectedMeals(
        meals,
        new Date().toISOString(),
        current,
      );
      if (!current()) {
        if (deleted) context.session.changed();
        return;
      }
      if (!deleted) {
        notify({ message: t('diet.export.deleteSelectionChanged') });
        return;
      }
      const date = context.session.getState().date;
      endSelection(false, true);
      context.session.changed({
        deletionNotice: { date, selectionEnded: true },
      });
    } catch {
      if (current())
        notify({ message: t('diet.error.saveFailed'), tone: 'danger' });
    } finally {
      stop();
      foreground.remove();
      inspect.current = undefined;
      pending.current = false;
      setBusy(false);
    }
  }
  return { busy, pending, run };
}
