import { navigationText } from '../../i18n/navigation';
import { ModalShortRailCloseEscape } from '../../layout/ModalShortRailCloseEscape';
import {
  PersonalSourceModalMeasurement,
  usePersonalSourceModalClearance,
} from './PersonalSourceModalMeasurement';
import {
  FloatingTopActionHost,
  topCloseAction,
} from '../../layout/FloatingTopActionHost';
import { PersonalSourceHeading } from './PersonalSourceHeading';
import { useRef, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import {
  MeasuredSurfaceContent,
  useMeasuredSurfaceInsets,
} from '../../navigation/MeasuredNavigationSurface';
import { ModalGlassCloseSurface } from '../../layout/ModalGlassCloseAction';
import { useMeasuredModalRailDismissal } from '../../layout/useMeasuredModalRailDismissal';
import { PageHeading } from '../../layout/PageHeading';
import { pageHeadingStyles } from '../../layout/pageHeadingPresentation';
import { useRetainedMeasuredModalRail } from '../../layout/useRetainedMeasuredModalRail';
import {
  MeasuredModalGeometry,
  useMeasuredModalPresentation,
  useModalCompactActionLane,
  useOwnedModalCompactClose,
} from '../../layout/MeasuredModalRail';
import { NavigationModal } from '../../navigation/NavigationModal';
import { NavigationPrimaryActionContext } from '../../navigation/useNavigationPrimaryAction';
import { appColors } from '../../layout/appColors';
import { t } from '../../i18n';
import { appSpacing } from '../../layout/appSpacing';
/** Keep the title and dismissal stable while the protected body changes state. */
export function PersonalSourceSheet({
  children,
  close,
  visible = true,
  title = t('ragConversation.tool.sourceKind.personalRecord'),
  onDismiss,
  testID = 'conversation-personal-source-sheet',
}: {
  readonly children: ReactNode;
  readonly close: () => void;
  readonly visible?: boolean;
  readonly title?: string;
  readonly onDismiss?: () => void;
  readonly testID?: string;
}) {
  const closing = useRef(false);
  const { fullWindow, modalProps } = useMeasuredModalPresentation();
  const dismiss = () => {
    if (closing.current) return;
    closing.current = true;
    close();
  };
  return (
    <NavigationModal
      visible={visible}
      {...modalProps}
      allowSwipeDismissal={!fullWindow}
      onRequestClose={dismiss}
      onDismiss={onDismiss}
      testID={testID}
    >
      <MeasuredModalGeometry>
        <PersonalSourceSheetBody
          dismiss={dismiss}
          fullWindow={fullWindow}
          visible={visible}
          title={title}
        >
          {children}
        </PersonalSourceSheetBody>
      </MeasuredModalGeometry>
    </NavigationModal>
  );
}
function PersonalSourceSheetBody({
  dismiss,
  children,
  fullWindow,
  visible,
  title,
}: {
  readonly dismiss: () => void;
  readonly fullWindow: boolean;
  readonly visible: boolean;
  readonly title: string;
  readonly children: ReactNode;
}) {
  const insets = useMeasuredSurfaceInsets();
  // Its own current window decides where Close belongs.
  const rail = useRetainedMeasuredModalRail(insets, true);
  const { occupiedShort } = useModalCompactActionLane();
  const compact = useOwnedModalCompactClose(
    rail,
    !rail && !occupiedShort,
    dismiss,
    fullWindow,
    !visible,
  );
  const dismissal = useMeasuredModalRailDismissal(
    rail,
    dismiss,
    occupiedShort,
    {
      actionId: 'page:close-personal-source',
      testID: 'conversation-personal-source-close',
      label: navigationText.close.accessibilityLabel,
      allowEscape: fullWindow,
      disabled: !visible,
    },
  );
  const recoverClose = dismissal.recoverClose;
  const body = usePersonalSourceModalClearance(recoverClose, children);
  const label = navigationText.close.accessibilityLabel;
  const closeAction = topCloseAction(
    'page:close-personal-source',
    'conversation-personal-source-close',
    label,
  );
  const heading = (
    <PageHeading style={styles.heading} testID="ai-feature-source-heading">
      {title}
    </PageHeading>
  );
  const close = <ModalGlassCloseSurface control={dismissal.control} />;
  return (
    <View
      style={styles.window}
      accessibilityViewIsModal
      ref={body.root}
      onLayout={recoverClose ? body.invalidate : undefined}
      onAccessibilityEscape={dismissal.activateAccessibilityEscape}
    >
      {rail ? (
        <View
          style={[
            styles.railDock,
            rail.side === 'left' ? styles.left : styles.right,
          ]}
        >
          {close}
        </View>
      ) : null}
      <FloatingTopActionHost
        actions={compact.show ? [closeAction] : []}
        onAction={compact.activate}
      >
        <MeasuredSurfaceContent style={styles.screen}>
          <View
            style={[
              styles.screen,
              pageHeadingStyles.inset,
              styles.content,
              // The title scrolls with the source below it, under the button.
              compact.show && styles.lentHeading,
              rail &&
                (rail.side === 'left'
                  ? { marginLeft: Math.max(0, rail.laneWidth - insets.left) }
                  : {
                      marginRight: Math.max(0, rail.laneWidth - insets.right),
                    }),
            ]}
            testID="conversation-personal-source-content"
          >
            {compact.show ? null : recoverClose ? (
              <View ref={body.heading} onLayout={body.invalidate}>
                {heading}
              </View>
            ) : (
              heading
            )}
            <NavigationPrimaryActionContext.Provider value={null}>
              <PersonalSourceModalMeasurement.Provider value={body.port}>
                <PersonalSourceHeading.Provider
                  value={compact.show ? heading : null}
                >
                  {children}
                </PersonalSourceHeading.Provider>
              </PersonalSourceModalMeasurement.Provider>
            </NavigationPrimaryActionContext.Provider>
          </View>
        </MeasuredSurfaceContent>
      </FloatingTopActionHost>
      {recoverClose && body.clearance && (
        <ModalShortRailCloseEscape
          action={closeAction}
          onClose={dismissal.activateRailEscape}
          ownedSide={rail?.side}
          ownedAxis={rail?.ownedAxis}
          testID="conversation-personal-source-close-escape"
          contentClearance={body.clearance}
        />
      )}
    </View>
  );
}
const styles = StyleSheet.create({
  window: { flex: 1, backgroundColor: appColors.background },
  screen: { flex: 1, minWidth: 0 },
  content: { gap: appSpacing.lg },
  lentHeading: { paddingTop: 0 },
  heading: { minWidth: 0, flexShrink: 1 },
  railDock: { position: 'absolute', top: 0, bottom: 0, zIndex: 1 },
  left: { left: 0 },
  right: { right: 0 },
});
