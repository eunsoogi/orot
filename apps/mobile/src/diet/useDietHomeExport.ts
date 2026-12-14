import { useShareLayout } from './MealSharePreview';
import type { NavigationRouteOwnership } from '../navigation/navigationRouteContracts';
import type { StoredMeal } from '@orot/storage';
import { useRef } from 'react';
import type { DietNoticeContent } from './DietNotice';
import type { MealPhotoFiles } from './mealPhotoNative';
import type { DietHomeExportRail } from './dietHomeSelectionRailActions';
import { useDietExportSelection } from './useDietExportSelection';
import { useAnnounceDietExportNotice } from './dietExportAnnouncement';
import { useMealPhotoExport } from './useMealPhotoExport';
import { mealLocalDate } from '@orot/domain';
import { sameSelectedMeal } from './dietSelectedMealDeletion';
import {
  useDietSelectedMealDeletion,
  type SelectedMealDeletionContext,
} from './useDietSelectedMealDeletion';

/**
 * 식단 목록 export (SPEC 4.2, DESIGN_SPEC 5): selection mode and the rail or header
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
  actionCurrent,
  routeOwner,
  deleteContext,
  date,
}: {
  admission: { readonly current: boolean };
  actionCurrent?: () => boolean;
  routeOwner?: NavigationRouteOwnership;
  deleteContext?: SelectedMealDeletionContext;
  date?: string;
  files: Record<string, MealPhotoFiles> | null;
  meals: readonly StoredMeal[];
  pendingUndoMealId: string | null;
  canSelect: boolean;
  onNotice: (notice: DietNoticeContent | null) => void;
}) {
  const selection = useDietExportSelection({
    owner: admission,
    files,
    pendingUndoMealId,
    onNotice,
  });
  const selecting = selection.active;
  const announceExport = useAnnounceDietExportNotice();
  const announcedOutcome = useRef(false);
  const exporter = useMealPhotoExport(notice => {
    selection.notify(notice);
    if (!notice) announcedOutcome.current = false;
    else if (announceExport(notice)) announcedOutcome.current = true;
  });
  const deletion = useDietSelectedMealDeletion(
    deleteContext,
    selection.notify,
    selection.end,
  );
  const eligibleToDelete = () =>
    selection.choices.length > 0 &&
    selection.choices.every(({ stored }) => {
      if (stored.meal.id === pendingUndoMealId) return false;
      if (
        mealLocalDate(stored.meal.occurredAt, stored.meal.utcOffsetMinutes) !==
        date
      )
        return true;
      const live = meals.find(item => item.meal.id === stored.meal.id);
      return live !== undefined && sameSelectedMeal(stored, live);
    });
  const onDelete = () =>
    deletion.run(
      selection.choices,
      () =>
        selecting &&
        selection.deletionCurrent() &&
        eligibleToDelete() &&
        !exporter.isRunning() &&
        routeOwner?.isCurrent() !== false,
    );
  const latest = useRef({
    admission,
    files,
    meals,
    canSelect,
    busy: exporter.busy,
    pendingUndoMealId,
  });
  latest.current = {
    admission,
    files,
    meals,
    canSelect,
    busy: exporter.busy,
    pendingUndoMealId,
  };
  const start = (stored?: StoredMeal) => {
    const current = latest.current;
    return (
      current.admission === admission &&
      admission.current &&
      actionCurrent?.() !== false &&
      routeOwner?.isCurrent() !== false &&
      current.canSelect &&
      !current.busy &&
      !deletion.pending.current &&
      current.files === files &&
      current.pendingUndoMealId === pendingUndoMealId &&
      (!stored || (current.files !== null && current.meals.includes(stored))) &&
      selection.start(stored)
    );
  };
  const busy = exporter.busy || deletion.busy;
  const preview = useShareLayout(selecting ? selection.choices : [], busy);
  const onExport = () => {
    let retired = false;
    const isAdmitted = () =>
      !retired &&
      !deletion.pending.current &&
      admission.current &&
      actionCurrent?.() !== false &&
      (!actionCurrent || routeOwner?.isCurrent() !== false);
    if (!selecting || !isAdmitted() || !preview.ready) return;
    const subscribeOwner =
      actionCurrent && routeOwner
        ? (notify: () => void) =>
            routeOwner.subscribe(() => {
              if (routeOwner.isCurrent() === false) retired = true;
              notify();
            })
        : undefined;
    exporter
      .run(
        selection.choices,
        'diet-export-execute',
        () => {
          const queueAfterNotice = announcedOutcome.current;
          announcedOutcome.current = false;
          selection.end(queueAfterNotice);
        },
        isAdmitted,
        subscribeOwner,
        preview.readLayout,
        preview.retryPreview,
      )
      .catch(() => undefined);
  };
  const rail: DietHomeExportRail = {
    selecting,
    canSelect: canSelect && !exporter.busy,
    onSelect: () => {
      start();
    },
    meals: selecting ? selection.meals : 0,
    photos: selecting ? selection.photos : 0,
    previewReady: preview.ready,
    exporting: busy,
    onExport,
    deleting: deletion.busy,
    canDelete:
      Boolean(deleteContext) && selecting && Boolean(eligibleToDelete()),
    onDelete: () => {
      onDelete().catch(() => undefined);
    },
    onCancel: () => {
      if (!deletion.pending.current) selection.end();
    },
  };
  /** Selection replaces opening a meal; nothing changes while exporting. */
  const cardProps = (stored: StoredMeal, onOpen: () => void) =>
    selecting
      ? {
          selection: selection.cardSelection(stored),
          onOpen: () =>
            exporter.isRunning() || deletion.pending.current
              ? undefined
              : selection.toggle(stored),
        }
      : {
          onOpen,
          onSelectForExport:
            canSelect &&
            files !== null &&
            !exporter.busy &&
            selection.cardSelection(stored).selectable
              ? () => start(stored)
              : undefined,
        };
  return {
    selecting,
    busy,
    preview,
    preparing: selecting && exporter.preparing,
    rail,
    cardProps,
  };
}
