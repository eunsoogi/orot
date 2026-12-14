import { useShareLayout } from './MealSharePreview';
import type { StoredMeal } from '@orot/storage';
import { useEffect, useRef, useState } from 'react';
import { t } from '../i18n';
import type { NavigationRouteOwnership } from '../navigation/navigationRouteContracts';
import { AppButton } from '../layout/AppButton';
import { appColors } from '../layout/appColors';
import { AppSymbol } from '../layout/AppSymbol';
import type { DietNoticeContent } from './DietNotice';
import { mealExportChoice } from './mealPhotoExport';
import type { MealPhotoFiles } from './mealPhotoNative';
import { mealExportLabel } from './useDietDuoSidebar';
import { useAnnounceDietExportNotice } from './dietExportAnnouncement';
import { useMealPhotoExport } from './useMealPhotoExport';

const anchor = 'diet-meal-export';

/**
 * "내보내기" on 식사 상세 (SPEC 4.3, DESIGN_SPEC 4.3): the meal's usable photos, unavailable
 * without one, while the screen is busy, while "시각 고치기" is open, and while exporting.
 * The screen has one notice slot: a completed export or an export notice clears the detail
 * notice (`clearError`), and an edit starting (`busy`) clears the export one. Starting an
 * export alone leaves the detail notice, so a quiet end shows it again (#3315).
 */
export function useMealDetailExport({
  stored,
  files,
  busy,
  clearError,
  owner,
}: {
  stored: StoredMeal | null;
  files: Record<string, MealPhotoFiles> | null;
  busy: boolean;
  clearError: () => void;
  owner?: NavigationRouteOwnership;
}) {
  const selected = useRef({ stored, files, owner });
  selected.current = { stored, files, owner };
  const [notice, setNotice] = useState<DietNoticeContent | null>(null);
  useEffect(() => {
    if (busy) setNotice(null);
  }, [busy]);
  const [pickerOpen, setPickerOpen] = useState(false);
  const announceExport = useAnnounceDietExportNotice();
  const exporter = useMealPhotoExport(shown => {
    setNotice(shown);
    if (shown) clearError();
    announceExport(shown);
  });
  const choice = stored ? mealExportChoice(stored, files) : null;
  const photos = choice?.photoIds.length ?? 0;
  const controlsDisabled = photos === 0 || busy || pickerOpen || exporter.busy;
  const preview = useShareLayout(choice ? [choice] : [], controlsDisabled);
  // Gate export until the rendered preview digests match the current display options.
  const disabled = controlsDisabled || !preview.ready;
  const onExport = () => {
    if (!choice || disabled) return;
    let retired = false;
    const admitted = () =>
      !retired &&
      selected.current.stored === stored &&
      selected.current.files === files &&
      selected.current.owner === owner &&
      owner?.isCurrent() !== false;
    const subscribe = owner
      ? (notify: () => void) =>
          owner.subscribe(() => {
            if (!admitted()) retired = true;
            notify();
          })
      : undefined;
    exporter
      .run(
        [choice],
        anchor,
        clearError,
        admitted,
        subscribe,
        preview.readLayout,
        preview.retryPreview,
      )
      .catch(() => undefined);
  };
  return {
    preview,
    canPreview: !controlsDisabled,
    notice,
    preparing: exporter.preparing,
    onPickerOpenChange: setPickerOpen,
    rail: { photos, disabled, busy: exporter.busy, onExport },
  };
}

export function MealDetailExportButton({
  rail,
  testID = anchor,
}: {
  readonly rail: ReturnType<typeof useMealDetailExport>['rail'];
  readonly testID?: string;
}) {
  return (
    <AppButton
      accessibilityLabel={mealExportLabel(rail.photos)}
      busy={rail.busy}
      disabled={rail.disabled}
      leadingContent={
        <AppSymbol
          color={appColors.primaryText}
          name="square.and.arrow.up"
          size={18}
        />
      }
      onPress={rail.onExport}
      testID={testID}
      title={t('diet.export.title')}
      variant="secondary"
    />
  );
}
