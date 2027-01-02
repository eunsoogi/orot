import type { ReactNode } from 'react';
import { Modal, ScrollView, StyleSheet, View } from 'react-native';
import { useMeasuredSurfaceInsets } from '../navigation/MeasuredNavigationSurface';
import { t } from '../i18n';
import { appColors } from '../layout/appColors';
import { appSpacing } from '../layout/appSpacing';
import {
  FloatingTopActionHost,
  topCloseAction,
  useTopActionClearance,
} from '../layout/FloatingTopActionHost';
import {
  MeasuredModalCloseButton,
  MeasuredModalGeometry,
  useMeasuredModalClosePlacement,
  useMeasuredModalPresentation,
} from '../layout/MeasuredModalRail';
import { ModalShortRailCloseEscape } from '../layout/ModalShortRailCloseEscape';
import { useMeasuredModalShortCloseContent } from '../layout/useMeasuredModalShortCloseContent';

/** The window of an admitted panel. Its close is the only way it owns out. */
export function ConversationA2UIModalView({
  close,
  panel,
}: {
  readonly close: () => void;
  readonly panel: ReactNode;
}) {
  const { fullWindow, modalProps } = useMeasuredModalPresentation();
  return (
    <Modal visible onRequestClose={close} animationType="none" {...modalProps}>
      <MeasuredModalGeometry>
        <ConversationA2UIModalBody
          close={close}
          panel={panel}
          fullWindow={fullWindow}
        />
      </MeasuredModalGeometry>
    </Modal>
  );
}

function ConversationA2UIModalBody({
  close,
  panel,
  fullWindow,
}: {
  readonly close: () => void;
  readonly panel: ReactNode;
  readonly fullWindow: boolean;
}) {
  const insets = useMeasuredSurfaceInsets();
  const {
    rail,
    showCompactClose,
    recoverClose,
    activateCompactClose,
    activateRailEscape,
    activateAccessibilityEscape,
  } = useMeasuredModalClosePlacement(appSpacing.xl, close, fullWindow, {
    testID: 'conversation-a2ui-close-modal',
    label: t('savedMemory.close'),
    allowEscape: fullWindow,
  });
  const clearance = useTopActionClearance();
  const label = t('savedMemory.close');
  const closeAction = topCloseAction(
    'page:a2ui-close',
    'conversation-a2ui-close-modal',
    label,
  );
  const body = useMeasuredModalShortCloseContent(recoverClose, panel);
  return (
    <View
      accessibilityViewIsModal
      ref={body.root}
      onLayout={recoverClose ? body.invalidate : undefined}
      onAccessibilityEscape={activateAccessibilityEscape}
      style={styles.window}
    >
      <FloatingTopActionHost
        actions={showCompactClose ? [closeAction] : []}
        onAction={activateCompactClose}
      >
        <View
          style={[
            styles.sheet,
            fullWindow && {
              paddingTop: Math.max(insets.top, appSpacing.xl),
              paddingBottom: Math.max(insets.bottom, appSpacing.xl),
            },
            rail?.content,
            // The panel scrolls on under the button, so its margins scroll too.
            showCompactClose && [
              styles.underClose,
              { marginTop: fullWindow ? insets.top : 0 },
            ],
          ]}
        >
          <ScrollView
            ref={body.scroll}
            onLayout={recoverClose ? body.invalidate : undefined}
            onContentSizeChange={recoverClose ? body.invalidate : undefined}
            onScroll={recoverClose ? body.onScroll : undefined}
            bounces={recoverClose ? false : undefined}
            contentContainerStyle={
              showCompactClose && {
                paddingTop: clearance,
                paddingHorizontal: appSpacing.xl,
                paddingBottom: Math.max(
                  fullWindow ? insets.bottom : 0,
                  appSpacing.xl,
                ),
              }
            }
          >
            {panel}
          </ScrollView>
        </View>
      </FloatingTopActionHost>
      {recoverClose && body.clearance && (
        <ModalShortRailCloseEscape
          action={closeAction}
          onClose={activateRailEscape}
          ownedSide={rail?.rail.side}
          ownedAxis={rail?.rail.ownedAxis}
          testID="conversation-a2ui-close-escape"
          contentClearance={body.clearance}
        />
      )}
      {rail && <MeasuredModalCloseButton measurement={rail} />}
    </View>
  );
}

const styles = StyleSheet.create({
  window: { flex: 1, backgroundColor: appColors.background },
  sheet: { flex: 1, padding: appSpacing.xl },
  underClose: { padding: 0, paddingTop: 0, paddingBottom: 0 },
});
