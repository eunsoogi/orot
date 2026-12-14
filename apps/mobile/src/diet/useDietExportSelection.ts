import type { StoredMeal } from '@orot/storage';
import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo } from 'react-native';
import { t } from '../i18n';
import { announceDietExportSelectionEnd } from './dietExportAnnouncement';
import type { DietNoticeContent } from './DietNotice';
import {
  MEAL_EXPORT_PHOTO_LIMIT,
  mealExportChoice,
  type MealExportChoice,
} from './mealPhotoExport';
import type { MealPhotoFiles } from './mealPhotoNative';

/** Spoken counts wait for the last of quick changes (DESIGN_SPEC 8.2). */
export const SELECTION_ANNOUNCE_DELAY_MS = 400;

export interface MealCardSelection {
  readonly selected: boolean;
  readonly selectable: boolean;
  /** Not selected, and its photos would pass the 20-photo limit. */
  readonly limited: boolean;
  readonly reason?: string;
}

/**
 * 식단 목록 selection mode (SPEC 4.2, DESIGN_SPEC 5.1). Chosen meals keep their photos as they
 * were when chosen, so the selection survives date changes. Meals without usable photos and a
 * meal waiting for undo cannot be chosen; a meal that would pass 20 photos stays unchosen and
 * explains the limit. The mode lives in this screen's state, so leaving the tab ends it.
 */
export function useDietExportSelection({
  owner,
  files,
  pendingUndoMealId,
  onNotice,
}: {
  owner: object;
  files: Record<string, MealPhotoFiles> | null;
  pendingUndoMealId: string | null;
  onNotice: (notice: DietNoticeContent | null) => void;
}) {
  const limitShown = useRef(false);
  type ChoiceState = {
    owner: object;
    chosen: ReadonlyMap<string, MealExportChoice>;
  };
  const [session, setSession] = useState<ChoiceState>();
  const latest = useRef<ChoiceState>(undefined);
  const active = session?.owner === owner;
  const chosen = active ? session.chosen : new Map<string, MealExportChoice>();
  const publish = (value: ChoiceState | undefined) => {
    latest.current = value;
    setSession(value);
  };
  const choices = [...chosen.values()];
  const photos = choices.reduce((sum, c) => sum + c.photoIds.length, 0);
  const meals = chosen.size;
  useAnnouncedCount(active, meals, photos);

  const choiceFor = (stored: StoredMeal) => mealExportChoice(stored, files);
  const selectable = (stored: StoredMeal) =>
    stored.deletedAt === null &&
    stored.meal.id !== pendingUndoMealId &&
    choiceFor(stored).photoIds.length > 0;
  const fits = (stored: StoredMeal, total: number) =>
    total + choiceFor(stored).photoIds.length <= MEAL_EXPORT_PHOTO_LIMIT;
  const announceLimit = () => {
    const message = t('diet.export.limit', { limit: MEAL_EXPORT_PHOTO_LIMIT });
    onNotice({ message });
    limitShown.current = true;
    AccessibilityInfo.announceForAccessibility(message);
  };

  const start = (stored?: StoredMeal) => {
    if (latest.current?.owner === owner) return false;
    if (stored && (!selectable(stored) || !fits(stored, 0))) return false;
    const choice = stored && choiceFor(stored);
    limitShown.current = false;
    // The first row and the mode publish in one owner-bound state change.
    publish({
      owner,
      chosen: choice ? new Map([[choice.stored.meal.id, choice]]) : new Map(),
    });
    AccessibilityInfo.announceForAccessibility(
      choice
        ? t('diet.export.selectedAnnouncement', {
            meals: 1,
            photos: choice.photoIds.length,
          })
        : t('diet.export.selectionStarted'),
    );
    return true;
  };
  const end = (queueAfterNotice = false) => {
    if (latest.current?.owner !== owner) return;
    publish(undefined);
    // The limit notice belongs to the selection; other notices stay.
    if (limitShown.current) onNotice(null);
    limitShown.current = false;
    announceDietExportSelectionEnd(
      t('diet.export.selectionEnded'),
      queueAfterNotice,
    );
  };
  const toggle = (stored: StoredMeal) => {
    const previous = latest.current;
    if (previous?.owner !== owner) return;
    const id = stored.meal.id;
    const next = new Map(previous.chosen);
    if (next.delete(id)) {
      publish({ owner, chosen: next });
      return;
    }
    if (!selectable(stored)) return;
    const total = [...next.values()].reduce(
      (count, choice) => count + choice.photoIds.length,
      0,
    );
    if (!fits(stored, total)) return announceLimit();
    publish({ owner, chosen: next.set(id, choiceFor(stored)) });
  };

  const cardSelection = (stored: StoredMeal): MealCardSelection => {
    const selected = chosen.has(stored.meal.id);
    const canSelect = selectable(stored);
    return {
      selected,
      selectable: canSelect,
      limited: !selected && canSelect && !fits(stored, photos),
      reason: canSelect ? undefined : t('diet.export.unselectable'),
    };
  };

  return {
    active,
    choices,
    /** Compare exact session object, not an unchanged-looking new selection. */
    selectionCurrent: () => active && latest.current === session,
    meals,
    photos,
    start,
    end,
    toggle,
    cardSelection,
    /** Shows another notice in place of the limit one, which `end` then leaves alone. */
    notify: (notice: DietNoticeContent | null) => {
      limitShown.current = false;
      onNotice(notice);
    },
  };
}

/** "식사 {n}개, 사진 {m}장 선택" once after the last change while selecting. */
function useAnnouncedCount(active: boolean, meals: number, photos: number) {
  const first = useRef(true);
  useEffect(() => {
    if (!active) {
      first.current = true;
      return;
    }
    // Entering the mode has its own announcement.
    if (first.current) {
      first.current = false;
      return;
    }
    const timer = setTimeout(
      () =>
        AccessibilityInfo.announceForAccessibility(
          t('diet.export.selectedAnnouncement', { meals, photos }),
        ),
      SELECTION_ANNOUNCE_DELAY_MS,
    );
    return () => clearTimeout(timer);
  }, [active, meals, photos]);
}
