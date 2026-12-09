import type { StoredMeal } from '@orot/storage';
import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo } from 'react-native';
import { t } from '../i18n';
import type { DietNoticeContent } from './DietNotice';
import {
  byMealTime,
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
  files,
  pendingUndoMealId,
  onNotice,
}: {
  files: Record<string, MealPhotoFiles> | null;
  pendingUndoMealId: string | null;
  onNotice: (notice: DietNoticeContent | null) => void;
}) {
  const [active, setActive] = useState(false);
  const limitShown = useRef(false);
  const [chosen, setChosen] = useState<ReadonlyMap<string, MealExportChoice>>(
    () => new Map(),
  );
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

  const start = () => {
    setChosen(new Map());
    setActive(true);
    AccessibilityInfo.announceForAccessibility(
      t('diet.export.selectionStarted'),
    );
  };
  const end = () => {
    setActive(false);
    setChosen(new Map());
    // The limit notice belongs to the selection; other notices stay (#3307 design P2-2).
    if (limitShown.current) onNotice(null);
    limitShown.current = false;
    AccessibilityInfo.announceForAccessibility(t('diet.export.selectionEnded'));
  };
  const toggle = (stored: StoredMeal) => {
    const id = stored.meal.id;
    if (chosen.has(id)) {
      const next = new Map(chosen);
      next.delete(id);
      setChosen(next);
      return;
    }
    if (!selectable(stored)) return;
    if (!fits(stored, photos)) return announceLimit();
    setChosen(new Map(chosen).set(id, choiceFor(stored)));
  };

  /** The shown day's selectable meals, all chosen already, or earliest first up to the limit. */
  const dayMeals = (dayList: readonly StoredMeal[]) =>
    dayList.filter(selectable);
  const dayChosen = (dayList: readonly StoredMeal[]) => {
    const candidates = dayMeals(dayList);
    return (
      candidates.length > 0 &&
      candidates.every(stored => chosen.has(stored.meal.id))
    );
  };
  const toggleDay = (dayList: readonly StoredMeal[]) => {
    const candidates = dayMeals(dayList);
    const next = new Map(chosen);
    if (dayChosen(dayList)) {
      for (const stored of candidates) next.delete(stored.meal.id);
      return setChosen(next);
    }
    let total = photos;
    let stopped = false;
    for (const stored of [...candidates].sort(byMealTime)) {
      if (next.has(stored.meal.id)) continue;
      if (!fits(stored, total)) {
        stopped = true;
        break;
      }
      next.set(stored.meal.id, choiceFor(stored));
      total += choiceFor(stored).photoIds.length;
    }
    setChosen(next);
    if (stopped) announceLimit();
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
    meals,
    photos,
    start,
    end,
    toggle,
    toggleDay,
    dayChosen,
    daySelectable: (dayList: readonly StoredMeal[]) =>
      dayMeals(dayList).length > 0,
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
