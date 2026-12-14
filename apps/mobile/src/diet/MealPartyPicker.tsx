import { MEAL_LIMITS } from '@orot/domain';
import { useRef, useState } from 'react';
import {
  Platform,
  requireNativeComponent,
  StyleSheet,
  useWindowDimensions,
  type NativeSyntheticEvent,
  type ViewProps,
} from 'react-native';
import { t } from '../i18n';
import { AppButton } from '../layout/AppButton';
import { NavigationModal } from '../navigation/NavigationModal';
import { DietEditorSheetSurface } from './DietEditorSheetSurface';
import { partyLabel } from './dietFormat';

interface NativePartyWheelProps extends ViewProps {
  readonly labels: readonly string[];
  readonly initialIndex: number;
  readonly wheelLabel: string;
  readonly confirmationRequested: boolean;
  readonly onConfirmSelection: (
    event: NativeSyntheticEvent<{ index: number }>,
  ) => void;
}

const NativePartyWheel =
  Platform.OS === 'ios'
    ? requireNativeComponent<NativePartyWheelProps>('DietPartyWheel')
    : null;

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
  if (!NativePartyWheel) return null;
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
        <NativePartyWheel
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
