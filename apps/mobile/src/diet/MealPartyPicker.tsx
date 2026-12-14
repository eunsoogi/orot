import { MEAL_LIMITS } from '@orot/domain';
import { useRef, useState } from 'react';
import { StyleSheet, useWindowDimensions } from 'react-native';
import { t } from '../i18n';
import { AppButton } from '../layout/AppButton';
import { NavigationModal } from '../navigation/NavigationModal';
import { DietEditorSheetSurface } from './DietEditorSheetSurface';
import { partyLabel } from './dietFormat';

import { NativeDietWheel } from './NativeDietWheel';

const partyLabels = () => [
  t('diet.party.unset'),
  ...Array.from({ length: MEAL_LIMITS.partySizeMaximum }, (_, index) =>
    partyLabel(index + 1)!,
  ),
];

/** A UIKit wheel owns its selection until the existing sheet confirms or cancels. */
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
  const [requested, setRequested] = useState(false);
  const pending = useRef(false);
  if (!NativeDietWheel) return null;
  const cancel = () => {
    pending.current = false;
    onCancel();
  };
  return (
    <NavigationModal
      visible
      onRequestClose={cancel}
      presentationStyle="pageSheet"
    >
      <DietEditorSheetSurface
        title={t('diet.detail.partyCustom')}
        onCancel={cancel}
        cancelTestID="diet-meal-details-cancel"
        testID="diet-meal-party-sheet"
        trailingAction={
          <AppButton
            title={t('diet.detail.partyConfirm')}
            size="compact"
            disabled={requested}
            onPress={() => {
              if (pending.current) return;
              pending.current = true;
              setRequested(true);
            }}
            testID="diet-meal-party-confirm"
          />
        }
      >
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
      </DietEditorSheetSurface>
    </NavigationModal>
  );
}

const styles = StyleSheet.create({
  wheel: { alignSelf: 'center', width: '100%', maxWidth: 320, height: 216 },
  shortWheel: { height: 152 },
});
