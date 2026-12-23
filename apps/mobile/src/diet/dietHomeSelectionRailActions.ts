import { t } from '../i18n';
import { MEAL_EXPORT_PHOTO_LIMIT } from './mealPhotoExport';
import type { NavigationRouteAction } from '../navigation/useNavigationPrimaryAction';

/** List export on the Duo rail: entering selection, or running and leaving it. */
export interface DietHomeExportRail {
  readonly selecting: boolean;
  readonly canSelect: boolean;
  readonly onSelect: () => void;
  readonly meals: number;
  readonly photos: number;
  readonly exporting: boolean;
  readonly onExport: () => void;
  readonly onCancel: () => void;
  readonly canDelete: boolean;
  readonly deleting: boolean;
  readonly onDelete: () => void | Promise<void>;
}

/**
 * Selection order is fixed: Close, Share, Delete. Busy or disabled state and the
 * room on the rail never reorder it, so nothing else takes the place of Delete.
 * No action asks for bottom-row priority, which would skip Close for Share.
 */
export function homeExportActions(
  rail: DietHomeExportRail,
): NavigationRouteAction[] {
  if (!rail.selecting)
    return [
      {
        id: 'diet-export-select',
        label: t('diet.export.title'),
        accessibilityLabel: t('diet.export.selectLabel'),
        accessibilityHint: t('diet.export.selectHint'),
        testID: 'diet-export-select',
        systemImageName: 'square.and.arrow.up',
        navigationPriority: 'secondary',
        emphasis: 'secondary',
        disabled: !rail.canSelect,
        onPress: rail.onSelect,
      },
    ];
  const { meals, photos, exporting, deleting } = rail;
  return [
    {
      id: 'diet-export-cancel',
      label: t('diet.cancel'),
      accessibilityLabel: t('diet.cancel'),
      accessibilityHint: t('diet.export.cancelHint'),
      testID: 'diet-export-cancel',
      systemImageName: 'xmark',
      navigationPriority: 'secondary',
      emphasis: 'secondary',
      disabled: exporting || deleting,
      onPress: rail.onCancel,
    },
    {
      id: 'diet-export-execute',
      label: t('diet.export.title'),
      accessibilityLabel: t(
        photos > MEAL_EXPORT_PHOTO_LIMIT
          ? 'diet.export.executeFirstLabel'
          : 'diet.export.executeLabel',
        { meals, photos, limit: MEAL_EXPORT_PHOTO_LIMIT },
      ),
      accessibilityHint: t('diet.export.executeHint'),
      testID: 'diet-export-execute',
      systemImageName: 'square.and.arrow.up',
      emphasis: 'secondary',
      disabled: photos === 0 || exporting || deleting,
      busy: exporting,
      onPress: rail.onExport,
    },
    {
      id: 'diet-export-delete',
      label: t('diet.export.deleteSelected'),
      accessibilityLabel: t('diet.export.deleteSelected'),
      testID: 'diet-export-delete',
      systemImageName: 'trash',
      destructive: true,
      disabled: !rail.canDelete || exporting || deleting,
      busy: deleting,
      onPress: rail.onDelete,
    },
  ];
}
