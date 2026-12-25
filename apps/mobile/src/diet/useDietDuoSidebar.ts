import { t } from '../i18n';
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

/** Both observed Duo edges use the common dock, including its More and bottom fallbacks. */
export function useDietHomeSidebar({
  addBusy,
  onAdd,
  pendingUndo,
  onUndo,
  exportRail,
  floatingHomeActions = false,
}: {
  addBusy: boolean;
  onAdd: () => void;
  pendingUndo: boolean;
  onUndo: () => void;
  exportRail: DietHomeExportRail;
  floatingHomeActions?: boolean;
}) {
  const add: NavigationRouteAction = {
    id: 'diet-add',
    label: t('diet.addPhoto'),
    accessibilityLabel: t('diet.addPhotoLabel'),
    accessibilityHint: t('diet.addPhotoHint'),
    testID: 'diet-add',
    systemImageName: 'plus',
    navigationPriority: 'primary',
    emphasis: 'secondary',
    disabled: addBusy,
    busy: addBusy,
    onPress: onAdd,
  };
  const exports = homeExportActions(exportRail);
  const undo = dietUndoNavigationAction(onUndo);
  // The shared dock keeps Close and Delete in place and moves the rest to More.
  // During selection a late undo joins without bottom-row priority: after Delete
  // on the rail, which starts with Close, and before it in a row, which ends with
  // Delete. The undo bar in the page stays available for it.
  const lateUndo = { ...undo, navigationPriority: 'secondary' } as const;
  const actions = exportRail.selecting
    ? [...exports, ...(pendingUndo ? [lateUndo] : [])]
    : [...(pendingUndo ? [undo] : []), add, ...exports];
  // Diet's root actions must remain at the top on wide no-rail layouts too.
  const admitted = useNavigationActionPlacement('all') === 'contextual';
  const hasDock = useNavigationRouteActions(
    actions,
    // A verified bottom viewport can own this group's shared floating title lane.
    admitted && !floatingHomeActions,
  );
  const headerSelection = exportRail.selecting && !hasDock ? exports : [];
  return {
    hasDock,
    // Without a dock, a published undo opens a strip above the page. During
    // selection that would push Close, Share and Delete in the header down.
    undoBarPublishes: !hasDock && !exportRail.selecting,
    showsHeaderAdd: !exportRail.selecting && !hasDock,
    showsHeaderExport: !exportRail.selecting && !hasDock,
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

/** Register saved-meal actions with the common dock on either rail or the bottom bar. */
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
  const remove: NavigationRouteAction = {
    id: 'diet-meal-delete',
    label: t('diet.detail.delete'),
    accessibilityLabel: t('diet.detail.delete'),
    accessibilityHint: t('diet.detail.deleteHint'),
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
  const docked = useNavigationRouteActions([share, remove], editable);
  return { deleteDocked: docked, exportDocked: docked };
}

/** "이 식사 내보내기, 사진 3장", or without the count when no photo can be exported. */
export function mealExportLabel(photos: number): string {
  return photos > 0
    ? t('diet.export.mealLabel', { count: photos })
    : t('diet.export.mealLabelEmpty');
}
