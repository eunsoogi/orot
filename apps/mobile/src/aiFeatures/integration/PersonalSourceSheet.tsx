import { navigationText } from '../../i18n/navigation';
import { ModalShortRailCloseEscape } from '../../layout/ModalShortRailCloseEscape';
import {
  PersonalSourceModalMeasurement,
  usePersonalSourceMeasuredInline,
  usePersonalSourceModalClearance,
} from './PersonalSourceModalMeasurement';
import { FloatingModalActionHeader } from '../../layout/FloatingModalActionHeader';
import { useRef, type ReactNode } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import {
  SafeAreaView,
  useSafeAreaInsets,
} from 'react-native-safe-area-context';
import { ModalGlassCloseAction } from '../../layout/ModalGlassCloseAction';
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
import { AppText } from '../../layout/AppText';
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
  const insets = useSafeAreaInsets();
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
  const recoverClose = visible && fullWindow && !rail && occupiedShort;
  const body = usePersonalSourceModalClearance(recoverClose, children);
  const label = navigationText.close.accessibilityLabel;
  const heading = (
    <PageHeading style={styles.heading} testID="ai-feature-source-heading">
      {title}
    </PageHeading>
  );
  const close = (
    <ModalGlassCloseAction
      actionId="page:close-personal-source"
      close={dismiss}
      rail={rail}
      testID="conversation-personal-source-close"
    />
  );
  return (
    <View
      style={styles.window}
      accessibilityViewIsModal
      ref={body.root}
      onLayout={recoverClose ? body.invalidate : undefined}
      onAccessibilityEscape={dismiss}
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
      <SafeAreaView style={styles.screen}>
        <View
          style={[
            styles.screen,
            pageHeadingStyles.inset,
            styles.content,
            rail &&
              (rail.side === 'left'
                ? { marginLeft: Math.max(0, rail.laneWidth - insets.left) }
                : { marginRight: Math.max(0, rail.laneWidth - insets.right) }),
          ]}
          testID="conversation-personal-source-content"
        >
          {!compact.show ? (
            recoverClose ? (
              <View ref={body.heading} onLayout={body.invalidate}>
                {heading}
              </View>
            ) : (
              heading
            )
          ) : (
            <FloatingModalActionHeader
              label={label}
              onPress={compact.activate}
              testID="conversation-personal-source-close"
              gutter={0}
            >
              {heading}
            </FloatingModalActionHeader>
          )}
          <NavigationPrimaryActionContext.Provider value={null}>
            <PersonalSourceModalMeasurement.Provider value={body.port}>
              {children}
            </PersonalSourceModalMeasurement.Provider>
          </NavigationPrimaryActionContext.Provider>
        </View>
      </SafeAreaView>
      {recoverClose && body.clearance && (
        <ModalShortRailCloseEscape
          action={{
            id: 'page:close-personal-source',
            label,
            accessibilityLabel: label,
            testID: 'conversation-personal-source-close',
          }}
          onClose={dismiss}
          testID="conversation-personal-source-close-escape"
          contentClearance={body.clearance}
        />
      )}
    </View>
  );
}
export function PersonalSourceSheetStatus({
  unavailable,
  onLayout,
  ownsModalStatus = false,
}: {
  readonly unavailable: boolean;
  readonly onLayout?: () => void;
  readonly ownsModalStatus?: boolean;
}) {
  const measure = usePersonalSourceMeasuredInline(ownsModalStatus);
  return (
    <View
      testID={onLayout ? 'ai-feature-source-detail' : undefined}
      ref={measure?.ref}
      onLayout={
        measure
          ? () => {
              measure.layout();
              onLayout?.();
            }
          : onLayout
      }
      style={styles.status}
    >
      {!unavailable ? (
        <ActivityIndicator accessible accessibilityRole="progressbar" />
      ) : null}
      <AppText
        accessibilityRole={unavailable ? 'alert' : undefined}
        accessibilityLiveRegion="polite"
        style={styles.message}
        testID={
          unavailable
            ? 'ai-feature-source-unavailable'
            : 'ai-feature-source-loading'
        }
      >
        {t(
          unavailable
            ? 'aiFeatures.source.unavailable'
            : 'aiFeatures.source.loading',
        )}
      </AppText>
    </View>
  );
}
const styles = StyleSheet.create({
  window: { flex: 1, backgroundColor: appColors.background },
  screen: { flex: 1, minWidth: 0 },
  content: { gap: appSpacing.lg },
  heading: { minWidth: 0, flexShrink: 1 },
  railDock: { position: 'absolute', top: 0, bottom: 0, zIndex: 1 },
  left: { left: 0 },
  right: { right: 0 },
  status: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: appSpacing.compact,
  },
  message: { flexShrink: 1, color: appColors.secondary },
});
