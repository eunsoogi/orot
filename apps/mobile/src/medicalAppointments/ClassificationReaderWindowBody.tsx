import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { t } from '../i18n';
import { appColors } from '../layout/appColors';
import { appSpacing } from '../layout/appSpacing';
import {
  floatingModalActionTarget,
  FloatingModalPageActions,
} from '../layout/FloatingModalActionHeader';
import {
  MeasuredModalCloseButton,
  useMeasuredModalClosePlacement,
} from '../layout/MeasuredModalRail';
import { useMeasuredFullscreenActionLane } from '../layout/useMeasuredFullscreenActionLane';
import type { RailPreservingFullscreenPresentation } from '../layout/useRailPreservingModal';
import {
  useClassificationReaderCloseBand,
  type ClassificationReaderCloseBand,
} from './useClassificationReaderCloseBand';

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
  readonly closeBand?: ClassificationReaderCloseBand;
  readonly presentation: RailPreservingFullscreenPresentation;
}) {
  const { rail } = useMeasuredModalClosePlacement(appSpacing.lg);
  const lane = useMeasuredFullscreenActionLane({
    presentation,
    rail: rail?.rail,
    action: close,
    disabled: closing,
  });
  const owner = useClassificationReaderCloseBand(
    lane.showCompact ? closeBand : undefined,
  );
  const passiveContent = lane.passive
    ? {
        [lane.passive.side === 'left' ? 'paddingLeft' : 'paddingRight']:
          lane.passive.laneWidth + appSpacing.lg,
      }
    : undefined;
  const label = t('medicalAppointments.closeReader');
  const testID = 'classification-close-reader';
  return (
    <View
      ref={owner.root}
      style={styles.window}
      testID="classification-reader-window"
      accessibilityViewIsModal
      onAccessibilityEscape={closing ? undefined : close}
    >
      <SafeAreaView
        style={[styles.fill, rail?.content ?? passiveContent]}
        testID="classification-reader-safe-body"
      >
        <View
          style={styles.stageOwner}
          collapsable={false}
          ref={owner.host}
          onLayout={owner.onLayout}
          testID="classification-reader-action-owner"
        >
          {lane.showCompact && !owner.fits ? (
            <View
              style={styles.protectedBand}
              pointerEvents="none"
              testID="classification-reader-protected-band"
            />
          ) : null}
          {children}
          {lane.showCompact ? (
            <FloatingModalPageActions
              actions={[
                {
                  id: 'page:classification-close',
                  label,
                  accessibilityLabel: label,
                  testID,
                  disabled: closing,
                },
              ]}
              onAction={lane.activateCompact}
              insets={{ top: 0, left: 0, right: 0 }}
              testID="classification-reader-floating-close"
            />
          ) : null}
        </View>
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
  stageOwner: { flex: 1, minHeight: 0 },
  protectedBand: { height: floatingModalActionTarget },
});
