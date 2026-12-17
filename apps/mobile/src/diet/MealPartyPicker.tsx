import { measuredModalStyle } from '../layout/useRailPreservingModal';
import { MEAL_LIMITS } from '@orot/domain';
import { useRef, useState } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { t } from '../i18n';
import { appSpacing } from '../layout/appSpacing';
import { usePhotoViewerRail } from '../layout/usePhotoViewerRail';
import { NavigationModal } from '../navigation/NavigationModal';
import { ConfirmActionSheetSurface } from '../layout/ConfirmActionSheetSurface';
import { NativeDietWheel } from './NativeDietWheel';
import { partyLabel } from './dietFormat';

const partyLabels = () => [
  t('diet.party.unset'),
  ...Array.from({ length: MEAL_LIMITS.partySizeMaximum }, (_, index) =>
    partyLabel(index + 1)!,
  ),
];

/** A UIKit wheel owns its selection until the measured sheet confirms it. */
export function MealPartyPicker({
  party,
  onCancel,
  onConfirm,
}: {
  readonly party: number | null;
  readonly onCancel: () => void;
  readonly onConfirm: (value: number | null) => void;
}) {
  const { height } = useWindowDimensions();
  const presentingRail = usePhotoViewerRail({ top: 0, bottom: 0 });
  // The editor itself rechecks its viewport. UIKit presentation stays fixed
  // until dismissal so an in-flight wheel selection is never discarded.
  const [fullWindow] = useState(() => Boolean(presentingRail));
  const [requested, setRequested] = useState(false);
  const pending = useRef(false);
  if (!NativeDietWheel) return null;
  const cancel = () => {
    pending.current = false;
    onCancel();
  };
  const requestConfirmation = () => {
    if (pending.current) return;
    pending.current = true;
    setRequested(true);
  };
  return (
    <NavigationModal
      visible
      onRequestClose={cancel}
      presentationStyle={measuredModalStyle(fullWindow)}
    >
      <ConfirmActionSheetSurface
        cancel={{
          id: 'page:cancel-meal-party',
          label: t('diet.cancel'),
          testID: 'diet-meal-details-cancel',
        }}
        confirm={{
          id: 'page:confirm-meal-party',
          label: t('diet.detail.partyConfirm'),
          testID: 'diet-meal-party-confirm',
        }}
        confirmDisabled={requested}
        dockTestID="diet-meal-party-actions"
        onCancel={cancel}
        onConfirm={requestConfirmation}
        windowTestID="diet-meal-party-sheet"
      >
        <View style={styles.wheelLane}>
          <View style={styles.wheelBounds}>
            <NativeDietWheel
              labels={partyLabels()}
              initialIndex={party ?? 0}
              wheelLabel={t('diet.detail.party')}
              style={[styles.wheel, height < 420 && styles.shortWheel]}
              testID="diet-meal-party-picker"
              confirmationRequested={requested}
              onConfirmSelection={({ nativeEvent: { index } }) => {
                if (
                  !pending.current ||
                  !Number.isInteger(index) ||
                  index < 0 ||
                  index > MEAL_LIMITS.partySizeMaximum
                )
                  return;
                pending.current = false;
                onConfirm(index === 0 ? null : index);
              }}
            />
          </View>
        </View>
      </ConfirmActionSheetSurface>
    </NavigationModal>
  );
}

const styles = StyleSheet.create({
  wheelLane: {
    flex: 1,
    minWidth: 0,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: appSpacing.lg,
  },
  wheelBounds: { width: '100%', maxWidth: 320, overflow: 'hidden' },
  wheel: { width: '100%', height: 216 },
  shortWheel: { height: 152 },
});
