import type { StoredMeal } from '@orot/storage';
import { useState } from 'react';
import type { DietNoticeContent } from './DietNotice';
import type { MealPhotoFiles } from './mealPhotoNative';
import type { DietHomeExportRail } from './useDietDuoSidebar';
import { useDietExportSelection } from './useDietExportSelection';
import { useMealPhotoExport } from './useMealPhotoExport';

/**
 * 식단 목록 export (SPEC 4.2, DESIGN_SPEC 5): selection mode with its bar, the rail or header
 * actions, and running the export. A finished share ends the mode; a cancelled sheet or a
 * failure keeps the choice so it can be tried again.
 */
export function useDietHomeExport({
  admission,
  files,
  meals,
  pendingUndoMealId,
  canSelect,
  onNotice,
}: {
  admission: { readonly current: boolean };
  files: Record<string, MealPhotoFiles> | null;
  meals: readonly StoredMeal[];
  pendingUndoMealId: string | null;
  canSelect: boolean;
  onNotice: (notice: DietNoticeContent | null) => void;
}) {
  const selection = useDietExportSelection({
    files,
    pendingUndoMealId,
    onNotice,
  });
  // Choices can span dates, but cannot move between repository lifetimes.
  const [selectionOwner, setSelectionOwner] = useState<typeof admission>();
  const selecting = selection.active && selectionOwner === admission;
  const exporter = useMealPhotoExport(selection.notify);
  const onExport = () => {
    if (!selecting || !admission.current) return;
    exporter
      .run(
        selection.choices,
        'diet-export-execute',
        selection.end,
        () => admission.current,
      )
      .catch(() => undefined);
  };
  const rail: DietHomeExportRail = {
    selecting,
    canSelect: canSelect && !exporter.busy,
    onSelect: () => {
      if (!canSelect || !admission.current) return;
      setSelectionOwner(admission);
      selection.start();
    },
    meals: selecting ? selection.meals : 0,
    photos: selecting ? selection.photos : 0,
    exporting: exporter.busy,
    onExport,
    onCancel: selection.end,
  };
  const bar = {
    meals: selecting ? selection.meals : 0,
    photos: selecting ? selection.photos : 0,
    dayChosen: selection.dayChosen(meals),
    daySelectable: selection.daySelectable(meals),
    onToggleDay: () => selection.toggleDay(meals),
    exporting: exporter.busy,
    onExport,
    onCancel: selection.end,
  };
  /** Selection replaces opening a meal; nothing changes while exporting. */
  const cardProps = (stored: StoredMeal, onOpen: () => void) =>
    selecting
      ? {
          selection: selection.cardSelection(stored),
          onOpen: () => (exporter.busy ? undefined : selection.toggle(stored)),
        }
      : { onOpen };
  return {
    selecting,
    busy: exporter.busy,
    preparing: selecting && exporter.preparing,
    rail,
    bar,
    cardProps,
  };
}
