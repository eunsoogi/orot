import type { StoredMeal } from '@orot/storage';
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
  files,
  meals,
  pendingUndoMealId,
  canSelect,
  onNotice,
}: {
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
  const exporter = useMealPhotoExport(selection.notify);
  const onExport = () => {
    exporter
      .run(selection.choices, 'diet-export-execute', selection.end)
      .catch(() => undefined);
  };
  const rail: DietHomeExportRail = {
    selecting: selection.active,
    canSelect: canSelect && !exporter.busy,
    onSelect: selection.start,
    meals: selection.meals,
    photos: selection.photos,
    exporting: exporter.busy,
    onExport,
    onCancel: selection.end,
  };
  const bar = {
    meals: selection.meals,
    photos: selection.photos,
    dayChosen: selection.dayChosen(meals),
    daySelectable: selection.daySelectable(meals),
    onToggleDay: () => selection.toggleDay(meals),
    exporting: exporter.busy,
    onExport,
    onCancel: selection.end,
  };
  /** Selection replaces opening a meal; nothing changes while exporting. */
  const cardProps = (stored: StoredMeal, onOpen: () => void) =>
    selection.active
      ? {
          selection: selection.cardSelection(stored),
          onOpen: () => (exporter.busy ? undefined : selection.toggle(stored)),
        }
      : { onOpen };
  return {
    selecting: selection.active,
    busy: exporter.busy,
    preparing: exporter.preparing,
    rail,
    bar,
    cardProps,
  };
}
