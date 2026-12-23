import { ModalShortRailCloseEscape } from '../layout/ModalShortRailCloseEscape';
import { useMeasuredModalShortCloseContent } from '../layout/useMeasuredModalShortCloseContent';
import { MeasuredModalActionSurface } from '../layout/MeasuredModalActionSurface';
import type { ReactNode } from 'react';
import { Modal, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  MeasuredModalCloseButton,
  MeasuredModalGeometry,
  useMeasuredModalClosePlacement,
  useMeasuredModalPresentation,
} from '../layout/MeasuredModalRail';
import { appColors } from '../layout/appColors';
import { appSpacing } from '../layout/appSpacing';
import { t } from '../i18n';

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
  const insets = useSafeAreaInsets();
  const label = t('savedMemory.close');
  const {
    rail,
    showCompactClose,
    recoverClose,
    activateCompactClose,
    activateRailEscape,
    activateAccessibilityEscape,
  } = useMeasuredModalClosePlacement(appSpacing.xl, close, fullWindow, {
    testID: 'conversation-a2ui-close-modal',
    label: label,
    allowEscape: fullWindow,
  });
  const body = useMeasuredModalShortCloseContent(recoverClose, panel);
  return (
    <View
      accessibilityViewIsModal
      ref={body.root}
      onLayout={recoverClose ? body.invalidate : undefined}
      onAccessibilityEscape={activateAccessibilityEscape}
      style={styles.window}
    >
      <MeasuredModalActionSurface
        contentStyle={[
          styles.sheet,
          fullWindow && {
            paddingTop: Math.max(insets.top, appSpacing.xl),
            paddingBottom: Math.max(insets.bottom, appSpacing.xl),
          },
          rail?.content,
        ]}
        close={
          showCompactClose
            ? {
                label,
                onPress: activateCompactClose,
                testID: 'conversation-a2ui-close-modal',
              }
            : undefined
        }
      >
        <ScrollView
          ref={body.scroll}
          onLayout={recoverClose ? body.invalidate : undefined}
          onContentSizeChange={recoverClose ? body.invalidate : undefined}
          onScroll={recoverClose ? body.onScroll : undefined}
          bounces={recoverClose ? false : undefined}
        >
          {panel}
        </ScrollView>
      </MeasuredModalActionSurface>
      {recoverClose && body.clearance && (
        <ModalShortRailCloseEscape
          action={{
            id: 'page:a2ui-close',
            label,
            accessibilityLabel: label,
            testID: 'conversation-a2ui-close-modal',
          }}
          onClose={activateRailEscape}
          testID="conversation-a2ui-close-escape"
          contentClearance={body.clearance}
        />
      )}
      {rail && (
        <MeasuredModalCloseButton
          measurement={rail}
          close={close}
          label={label}
          testID="conversation-a2ui-close-modal"
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  window: { flex: 1, backgroundColor: appColors.background },
  sheet: { flex: 1, padding: appSpacing.xl },
});
