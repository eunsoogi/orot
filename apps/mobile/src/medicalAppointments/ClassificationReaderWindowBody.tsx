import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { t } from '../i18n';
import { appColors } from '../layout/appColors';
import { appSpacing } from '../layout/appSpacing';
import { MeasuredModalActionSurface } from '../layout/MeasuredModalActionSurface';
import type { ModalBodyTopClearance } from '../layout/measuredModalActionLayout';
import {
  MeasuredModalCloseButton,
  useMeasuredModalClosePlacement,
} from '../layout/MeasuredModalRail';
import { useMeasuredFullscreenActionLane } from '../layout/useMeasuredFullscreenActionLane';
import type { RailPreservingFullscreenPresentation } from '../layout/useRailPreservingModal';

export function ClassificationReaderWindowBody({
  children,
  close,
  closing,
  closeBand,
  presentation,
}: {
  readonly children: ReactNode;
  readonly close: () => void;
  readonly closing: boolean;
  readonly closeBand?: ModalBodyTopClearance;
  readonly presentation: RailPreservingFullscreenPresentation;
}) {
  const label = t('medicalAppointments.closeReader');
  const testID = 'classification-close-reader';
  const actionId = 'page:measured-modal-close';
  const {
    rail,
    recoverClose,
    activateRailEscape,
    activateAccessibilityEscape,
  } = useMeasuredModalClosePlacement(appSpacing.lg, close, presentation, {
    label,
    testID,
    actionId,
    allowEscape: true,
    disabled: closing,
  });
  const lane = useMeasuredFullscreenActionLane({
    presentation,
    rail: rail?.rail,
    action: close,
    disabled: closing,
  });
  const passiveContent = lane.passive
    ? {
        [lane.passive.side === 'left' ? 'paddingLeft' : 'paddingRight']:
          lane.passive.laneWidth + appSpacing.lg,
      }
    : undefined;
  return (
    <View
      style={styles.window}
      testID="classification-reader-window"
      accessibilityViewIsModal
      onAccessibilityEscape={closing ? undefined : activateAccessibilityEscape}
    >
      <SafeAreaView
        style={[styles.fill, rail?.content ?? passiveContent]}
        testID="classification-reader-safe-body"
      >
        <MeasuredModalActionSurface
          bodyTopClearance={lane.showCompact ? closeBand : undefined}
          railRecovery={
            recoverClose
              ? {
                  actions: [
                    {
                      id: actionId,
                      label,
                      accessibilityLabel: label,
                      systemImageName: 'xmark',
                      testID,
                    },
                  ],
                  onAction: activateRailEscape,
                  testID: 'classification-reader-rail-recovery',
                }
              : undefined
          }
          close={
            lane.showCompact
              ? {
                  label,
                  testID,
                  disabled: closing,
                  onPress: lane.activateCompact,
                }
              : undefined
          }
          contentTestID="classification-reader-action-owner"
        >
          {children}
        </MeasuredModalActionSurface>
      </SafeAreaView>
      {rail && (
        <MeasuredModalCloseButton
          measurement={rail}
          close={close}
          disabled={closing}
          label={label}
          testID={testID}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  window: { flex: 1, backgroundColor: appColors.background },
  fill: {
    flex: 1,
    paddingHorizontal: appSpacing.lg,
    backgroundColor: appColors.background,
  },
});
