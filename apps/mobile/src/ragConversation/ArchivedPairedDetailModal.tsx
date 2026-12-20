import { Modal, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { t } from '../i18n';
import { appColors } from '../layout/appColors';
import { FloatingModalActionHeader } from '../layout/FloatingModalActionHeader';
import {
  MeasuredModalCloseButton,
  MeasuredModalGeometry,
  useMeasuredModalClosePlacement,
  useMeasuredModalPresentation,
} from '../layout/MeasuredModalRail';
import { ModalShortRailCloseEscape } from '../layout/ModalShortRailCloseEscape';
import { useMeasuredModalShortCloseContent } from '../layout/useMeasuredModalShortCloseContent';
import type { ConversationA2UINode } from './conversationA2UI';
import { ConversationA2UISurface } from './ConversationA2UISurface';

/** Render only the already-admitted paired-detail body and its dismissal. */
export function ArchivedPairedDetailModal({
  body,
  close,
}: {
  readonly body: ConversationA2UINode;
  readonly close: () => void;
}) {
  const { fullWindow, modalProps } = useMeasuredModalPresentation();
  return (
    <Modal visible {...modalProps} onRequestClose={close}>
      <MeasuredModalGeometry>
        <ArchivedPairedDetailBody
          body={body}
          close={close}
          fullWindow={fullWindow}
        />
      </MeasuredModalGeometry>
    </Modal>
  );
}

function ArchivedPairedDetailBody({
  body,
  close,
  fullWindow,
}: {
  readonly body: ConversationA2UINode;
  readonly close: () => void;
  readonly fullWindow: boolean;
}) {
  const insets = useSafeAreaInsets();
  const { rail, showCompactClose, occupiedShort, activateCompactClose } =
    useMeasuredModalClosePlacement(0, close, fullWindow);
  const label = t('savedMemory.close');
  // Only the active full-window archive can recover Close. The same reader,
  // lease and scroll body stay mounted; this cannot admit archived content.
  const recoverClose = fullWindow && !rail && occupiedShort;
  const content = useMeasuredModalShortCloseContent(recoverClose, body);
  return (
    <View
      accessibilityViewIsModal
      ref={content.root}
      onLayout={recoverClose ? content.invalidate : undefined}
      onAccessibilityEscape={close}
      style={(fullWindow || rail) && styles.window}
    >
      <View
        style={[
          (fullWindow || rail) && styles.window,
          fullWindow && {
            paddingTop: insets.top,
            paddingBottom: insets.bottom,
          },
          rail?.content,
        ]}
      >
        {showCompactClose && (
          <FloatingModalActionHeader
            includeSideInsets
            label={label}
            onPress={activateCompactClose}
          />
        )}
        <ScrollView
          ref={content.scroll}
          onLayout={recoverClose ? content.invalidate : undefined}
          onContentSizeChange={recoverClose ? content.invalidate : undefined}
          onScroll={recoverClose ? content.onScroll : undefined}
          bounces={recoverClose ? false : undefined}
        >
          <ConversationA2UISurface root={body} />
        </ScrollView>
      </View>
      {recoverClose && content.clearance && (
        <ModalShortRailCloseEscape
          action={{
            id: 'page:archive-close',
            label: label,
            accessibilityLabel: label,
            testID: 'saved-paired-details-close',
          }}
          onClose={close}
          testID="saved-paired-details-close-escape"
          contentClearance={content.clearance}
        />
      )}
      {rail && (
        <MeasuredModalCloseButton
          measurement={rail}
          close={close}
          label={label}
          testID="saved-paired-details-close"
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  window: { flex: 1, backgroundColor: appColors.background },
});
