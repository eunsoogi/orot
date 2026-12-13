import { useContext } from 'react';
import { t } from '../i18n';
import { pageActionRailLayout } from '../navigation/navigationPageActionLayout';
import { fitsRailAnchorSplit } from '../navigation/navigationRailAnchorLayout';
import {
  NavigationRootLayoutContext,
  type NavigationRootLayout,
} from '../navigation/navigationRootLayout';
import { useNavigationActionPlacement } from '../navigation/useNavigationActionPlacement';
import type { NavigationRouteAction } from '../navigation/useNavigationPrimaryAction';
import { useNavigationRouteActions } from '../navigation/useNavigationRouteActions';
import {
  homeExportActions,
  type DietHomeExportRail,
} from './dietHomeSelectionRailActions';

/** "실행 취소" for a deleted meal, shared by the inline bar and the Duo rail. */
export function dietUndoNavigationAction(
  onUndo: () => void,
): NavigationRouteAction {
  return {
    id: 'diet-undo-delete',
    label: t('diet.undo'),
    navigationPriority: 'primary',
    accessibilityLabel: t('diet.undoAccessibility'),
    systemImageName: 'arrow.uturn.backward',
    testID: 'diet-undo-action',
    onPress: onUndo,
  };
}

/**
 * Page actions that fit the Duo right rail, or 0 when the screen keeps its body controls.
 * Duo is the observed hinge (`contextual`) with the rail on the right; width is never used,
 * and the left split keeps body controls until its rail anchors are verified (#3246 2.6).
 */
function useDietRailCapacity(rootTabs: boolean, actionCount: number): number {
  const placement = useNavigationActionPlacement();
  const layout: NavigationRootLayout = useContext(NavigationRootLayoutContext);
  if (
    placement !== 'contextual' ||
    layout.placement !== 'right' ||
    layout.railSide === 'left'
  )
    return 0;
  const rail = pageActionRailLayout({
    height: layout.windowHeight,
    top: layout.railTopInset,
    bottom: layout.railBottomInset,
    rootTabs,
    navigationCount: rootTabs ? 5 : 1,
    actionCount,
    hasContextualBack: !rootTabs,
  });
  return rail.fits ? rail.capacity : 0;
}

/**
 * 식단 목록 on the Duo rail: "사진 추가" in slot 0 and "내보내기" next, or "실행 취소" first
 * for the six-second undo, where "내보내기" gives way when only two fit. Selection mode shows
 * "내보내기" and "삭제" use the two available selection slots before "취소".
 * If undo leaves only one selection slot, it belongs to Delete. The header
 * keeps the selection controls that the rail cannot fit.
 */
export function useDietHomeSidebar({
  addBusy,
  onAdd,
  pendingUndo,
  onUndo,
  exportRail,
}: {
  addBusy: boolean;
  onAdd: () => void;
  pendingUndo: boolean;
  onUndo: () => void;
  exportRail: DietHomeExportRail;
}) {
  const add: NavigationRouteAction = {
    id: 'diet-add',
    label: t('diet.addPhoto'),
    accessibilityLabel: t('diet.addPhotoLabel'),
    testID: 'diet-add',
    systemImageName: 'plus',
    navigationPriority: 'primary',
    emphasis: 'primary',
    disabled: addBusy,
    busy: addBusy,
    onPress: onAdd,
  };
  const exports = homeExportActions(exportRail);
  const undoActions = pendingUndo ? [dietUndoNavigationAction(onUndo)] : [];
  const capacity = useDietRailCapacity(
    true,
    undoActions.length + (exportRail.selecting ? 0 : 1) + exports.length,
  );
  const remove = exports.find(action => action.id === 'diet-export-delete');
  const visible =
    exportRail.selecting && capacity - undoActions.length === 1 && remove
      ? [remove]
      : exports;
  const actions = [
    ...undoActions,
    ...(exportRail.selecting ? [] : [add]),
    ...visible,
  ].slice(0, capacity);
  const hasDock = useNavigationRouteActions(actions, capacity > 0);
  const docked = (action: NavigationRouteAction) =>
    hasDock && actions.includes(action);
  const headerSelection = exportRail.selecting
    ? exports.filter(action => !docked(action))
    : [];
  return {
    hasDock,
    showsHeaderAdd: !exportRail.selecting && !docked(add),
    showsHeaderExport: !exportRail.selecting && !docked(exports[0]!),
    showsSelectionActions: headerSelection.length > 0,
    exportActions: headerSelection,
  };
}

/** "내보내기" for one meal, wherever it shows. */
export interface MealDetailExportRail {
  readonly photos: number;
  readonly disabled: boolean;
  readonly busy: boolean;
  readonly onExport: () => void;
}

/**
 * 식사 상세 on the Duo rail: "내보내기" under Back (`railAnchor: 'top'`) and "이 식사 삭제"
 * alone at the rail end. When the rail cannot hold both apart, "내보내기" stays in the body and
 * the rail keeps only the delete. Registered before the screen's early returns, only while
 * editable.
 */
export function useMealDetailSidebar({
  editable,
  disabled,
  deleting,
  onDelete,
  exportRail,
}: {
  editable: boolean;
  disabled: boolean;
  deleting: boolean;
  onDelete: () => Promise<unknown> | void;
  exportRail: MealDetailExportRail;
}): { deleteDocked: boolean; exportDocked: boolean } {
  const capacity = useDietRailCapacity(false, 1);
  const layout = useContext(NavigationRootLayoutContext);
  const split =
    capacity > 0 &&
    layout.placement === 'right' &&
    fitsRailAnchorSplit({ layout, actionCount: 2 });
  const remove: NavigationRouteAction = {
    id: 'diet-meal-delete',
    label: t('diet.detail.delete'),
    accessibilityLabel: t('diet.detail.delete'),
    testID: 'diet-meal-delete',
    systemImageName: 'trash',
    destructive: true,
    railAnchor: 'bottom',
    disabled: disabled || deleting,
    busy: deleting,
    onPress: onDelete,
  };
  const share: NavigationRouteAction = {
    id: 'diet-meal-export',
    label: t('diet.export.title'),
    accessibilityLabel: mealExportLabel(exportRail.photos),
    testID: 'diet-meal-export',
    systemImageName: 'square.and.arrow.up',
    emphasis: 'secondary',
    railAnchor: 'top',
    disabled: exportRail.disabled,
    busy: exportRail.busy,
    onPress: exportRail.onExport,
  };
  const docked = useNavigationRouteActions(
    split ? [share, remove] : [remove],
    capacity > 0 && editable,
  );
  return { deleteDocked: docked, exportDocked: docked && split };
}

/** "이 식사 내보내기, 사진 3장", or without the count when no photo can be exported. */
export function mealExportLabel(photos: number): string {
  return photos > 0
    ? t('diet.export.mealLabel', { count: photos })
    : t('diet.export.mealLabelEmpty');
}
