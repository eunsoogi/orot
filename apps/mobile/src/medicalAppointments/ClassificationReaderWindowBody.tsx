import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { MeasuredSurfaceContent } from '../navigation/MeasuredNavigationSurface';
import { t } from '../i18n';
import { appColors } from '../layout/appColors';
import { appSpacing } from '../layout/appSpacing';
import {
  FloatingTopActionHost,
  useTopActionClearance,
} from '../layout/FloatingTopActionHost';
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
  const { rail, activateAccessibilityEscape } = useMeasuredModalClosePlacement(
    appSpacing.lg,
    close,
    presentation,
    {
      testID: 'classification-close-reader',
      label: t('medicalAppointments.closeReader'),
      allowEscape: false,
      disabled: closing,
    },
  );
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
  const contentRail = rail?.rail ?? lane.passive;
  const basePadding = {
    left:
      contentRail?.side === 'left'
        ? contentRail.laneWidth + appSpacing.lg
        : appSpacing.lg,
    right:
      contentRail?.side === 'right'
        ? contentRail.laneWidth + appSpacing.lg
        : appSpacing.lg,
  };
  const clearance = useTopActionClearance();
  const label = t('medicalAppointments.closeReader');
  const testID = 'classification-close-reader';
  return (
    <View
      ref={owner.root}
      style={styles.window}
      testID="classification-reader-window"
      accessibilityViewIsModal
      onAccessibilityEscape={closing ? undefined : activateAccessibilityEscape}
    >
      <FloatingTopActionHost
        actions={
          lane.showCompact
            ? [
                {
                  id: 'page:classification-close',
                  label,
                  accessibilityLabel: label,
                  systemImageName: 'xmark',
                  testID,
                  disabled: closing,
                },
              ]
            : []
        }
        onAction={lane.activateCompact}
        testID="classification-reader-floating-close"
      >
        <MeasuredSurfaceContent
          style={[styles.fill, rail?.content ?? passiveContent]}
          basePadding={basePadding}
          testID="classification-reader-safe-body"
        >
          <View
            style={styles.stageOwner}
            collapsable={false}
            ref={owner.host}
            onLayout={owner.onLayout}
            testID="classification-reader-action-owner"
          >
            <View
              // This stage has pages and does not scroll, so only when its circle
              // or text would be under the button does it start below it.
              style={[
                styles.stageOwner,
                lane.showCompact && !owner.fits && { paddingTop: clearance },
              ]}
              testID="classification-reader-stage"
            >
              {children}
            </View>
          </View>
        </MeasuredSurfaceContent>
      </FloatingTopActionHost>
      {rail && <MeasuredModalCloseButton measurement={rail} />}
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
});
