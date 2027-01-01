import { t } from '../i18n';
import type { NavigationRouteAction } from '../navigation/useNavigationPrimaryAction';
import { useNavigationRouteActions } from '../navigation/useNavigationRouteActions';
import {
  homeExportActions,
  type DietHomeExportRail,
} from './dietHomeSelectionRailActions';

/** The shell places these actions: on a side rail, or on the top line beside Settings. */
export function useDietHomeSidebar({
  addBusy,
  onAdd,
  exportRail,
}: {
  addBusy: boolean;
  onAdd: () => void;
  exportRail: DietHomeExportRail;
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
  const actions = exportRail.selecting ? exports : [add, ...exports];
  useNavigationRouteActions(actions);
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
