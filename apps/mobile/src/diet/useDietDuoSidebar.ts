import { useContext } from 'react';
import { t } from '../i18n';
import { pageActionRailLayout } from '../navigation/navigationPageActionLayout';
import {
  NavigationRootLayoutContext,
  type NavigationRootLayout,
} from '../navigation/navigationRootLayout';
import { useNavigationActionPlacement } from '../navigation/useNavigationActionPlacement';
import type { NavigationRouteAction } from '../navigation/useNavigationPrimaryAction';
import { useNavigationRouteActions } from '../navigation/useNavigationRouteActions';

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
 * 식단 목록 on the Duo rail: "사진 추가" in slot 0, or "실행 취소" first for the six-second
 * undo with "사진 추가" next when it fits. One registration keeps the order deterministic.
 * `showsHeaderAdd` keeps the body "+" whenever the rail does not carry it.
 */
export function useDietHomeSidebar({
  addBusy,
  onAdd,
  pendingUndo,
  onUndo,
}: {
  addBusy: boolean;
  onAdd: () => void;
  pendingUndo: boolean;
  onUndo: () => void;
}) {
  const capacity = useDietRailCapacity(true, pendingUndo ? 2 : 1);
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
  const actions = (
    pendingUndo ? [dietUndoNavigationAction(onUndo), add] : [add]
  ).slice(0, capacity);
  const hasDock = useNavigationRouteActions(actions, capacity > 0);
  return {
    hasDock,
    showsHeaderAdd: !hasDock || !actions.includes(add),
  };
}

/**
 * 식사 상세 on the Duo rail: "이 식사 삭제" alone at the rail end, below Back and any later
 * top-anchored utility. Registered before the screen's early returns, only while editable.
 */
export function useMealDetailSidebar({
  editable,
  disabled,
  deleting,
  onDelete,
}: {
  editable: boolean;
  disabled: boolean;
  deleting: boolean;
  onDelete: () => Promise<unknown> | void;
}): boolean {
  const capacity = useDietRailCapacity(false, 1);
  return useNavigationRouteActions(
    [
      {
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
      },
    ],
    capacity > 0 && editable,
  );
}
