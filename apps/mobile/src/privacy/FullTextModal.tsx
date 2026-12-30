import type { ReactNode, RefObject } from 'react';
import { StyleSheet, View, type HostInstance } from 'react-native';
import { navigationText } from '../i18n/navigation';
import { appColors } from '../layout/appColors';
import {
  FloatingTopActionHost,
  topCloseAction,
} from '../layout/FloatingTopActionHost';
import {
  fullWindowOrientations,
  MeasuredModalCloseButton,
  MeasuredModalGeometry,
  useMeasuredModalClosePlacement,
} from '../layout/MeasuredModalRail';
import { ModalShortRailCloseEscape } from '../layout/ModalShortRailCloseEscape';
import { moveAccessibilityFocus } from '../layout/moveAccessibilityFocus';
import { PageHeading } from '../layout/PageHeading';
import { pageHeadingStyles } from '../layout/pageHeadingPresentation';
import SafeAreaLayout from '../layout/SafeAreaLayout';
import { useMeasuredModalShortCloseContent } from '../layout/useMeasuredModalShortCloseContent';
import { useModalRailContentInset } from '../layout/useModalRailContentInset';
import {
  useRailPreservingFullscreenPresentation,
  type RailPreservingFullscreenPresentation,
} from '../layout/useRailPreservingModal';
import { NavigationModal } from '../navigation/NavigationModal';
import { settingsGroupGap } from '../routes/settingsListColors';

interface FullTextModalProps {
  readonly id: string;
  readonly title: string;
  readonly visible: boolean;
  readonly onClose: () => void;
  /** The control that opened the text; VoiceOver goes back to it. */
  readonly returnFocus?: RefObject<HostInstance | null>;
  readonly children: ReactNode;
}

/** A read-only full text over the page that opened it. It holds no choice, so opening
 * or closing it never changes one. */
export function FullTextModal({
  visible,
  returnFocus,
  ...frame
}: FullTextModalProps) {
  const presentation = useRailPreservingFullscreenPresentation(visible);
  return (
    <NavigationModal
      onDismiss={() => moveAccessibilityFocus(returnFocus)}
      onRequestClose={frame.onClose}
      presentationStyle={presentation.style}
      supportedOrientations={fullWindowOrientations}
      testID={`privacy-notice-modal-${frame.id}`}
      visible={visible}
    >
      <MeasuredModalGeometry>
        <FullTextFrame {...frame} presentation={presentation} />
      </MeasuredModalGeometry>
    </NavigationModal>
  );
}

/** Close stands in the side area of a window that has one, and otherwise on the line of
 * the title. It never scrolls away with the text. */
function FullTextFrame({
  id,
  title,
  onClose,
  presentation,
  children,
}: Pick<FullTextModalProps, 'id' | 'title' | 'onClose' | 'children'> & {
  readonly presentation: RailPreservingFullscreenPresentation;
}) {
  const testID = `privacy-notice-modal-close-${id}`;
  const label = navigationText.close.accessibilityLabel;
  const {
    rail,
    showCompactClose,
    recoverClose,
    activateCompactClose,
    activateRailEscape,
    activateAccessibilityEscape,
  } = useMeasuredModalClosePlacement(0, onClose, presentation, {
    testID,
    label,
    allowEscape: true,
  });
  const railInset = useModalRailContentInset(rail);
  const content = useMeasuredModalShortCloseContent(recoverClose, id);
  const closeAction = topCloseAction(`page:${testID}`, testID, label);
  return (
    <View
      accessibilityViewIsModal
      onAccessibilityEscape={activateAccessibilityEscape}
      onLayout={recoverClose ? content.invalidate : undefined}
      ref={content.root}
      style={styles.window}
      testID={`privacy-notice-modal-window-${id}`}
    >
      <FloatingTopActionHost
        actions={showCompactClose ? [closeAction] : []}
        onAction={activateCompactClose}
      >
        <SafeAreaLayout
          outerScrollIndicator
          scrollable
          scrollTestID={`privacy-notice-modal-scroll-${id}`}
          shortModalCloseMeasure={recoverClose ? content : undefined}
        >
          <View style={railInset}>
            <View style={styles.content}>
              <PageHeading testID={`privacy-notice-modal-title-${id}`}>
                {title}
              </PageHeading>
              {children}
            </View>
          </View>
        </SafeAreaLayout>
      </FloatingTopActionHost>
      {recoverClose && content.clearance ? (
        <ModalShortRailCloseEscape
          action={closeAction}
          contentClearance={content.clearance}
          onClose={activateRailEscape}
          ownedAxis={rail?.rail.ownedAxis}
          ownedSide={rail?.rail.side}
          testID={`${testID}-escape`}
        />
      ) : null}
      {rail ? <MeasuredModalCloseButton measurement={rail} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  window: {
    flex: 1,
    backgroundColor: appColors.background,
  },
  content: {
    width: '100%',
    maxWidth: 680,
    alignSelf: 'center',
    // The safe area adds the space below the last line.
    ...pageHeadingStyles.inset,
    gap: settingsGroupGap,
  },
});
