import { Modal, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { t } from '../i18n';
import { appColors } from '../layout/appColors';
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
  const clearance = useTopActionClearance();
  const label = t('savedMemory.close');
  const closeAction = topCloseAction(
    'page:archive-close',
    'saved-paired-details-close',
    label,
  );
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
      style={styles.window}
    >
      <FloatingTopActionHost
        actions={showCompactClose ? [closeAction] : []}
        onAction={activateCompactClose}
      >
        <View
          style={[
            styles.window,
            fullWindow && {
              paddingTop: insets.top,
              paddingBottom: insets.bottom,
            },
            rail?.content,
          ]}
        >
          <ScrollView
            ref={content.scroll}
            onLayout={recoverClose ? content.invalidate : undefined}
            onContentSizeChange={recoverClose ? content.invalidate : undefined}
            onScroll={recoverClose ? content.onScroll : undefined}
            bounces={recoverClose ? false : undefined}
            contentContainerStyle={
              showCompactClose && { paddingTop: clearance }
            }
          >
            <ConversationA2UISurface root={body} />
          </ScrollView>
        </View>
      </FloatingTopActionHost>
      {recoverClose && content.clearance && (
        <ModalShortRailCloseEscape
          action={closeAction}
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
