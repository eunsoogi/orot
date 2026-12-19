import { navigationText } from '../../i18n/navigation';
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
  onDismiss,
  testID = 'conversation-personal-source-sheet',
}: {
  readonly children: ReactNode;
  readonly close: () => void;
  readonly visible?: boolean;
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
        <PersonalSourceSheetBody dismiss={dismiss}>
          {children}
        </PersonalSourceSheetBody>
      </MeasuredModalGeometry>
    </NavigationModal>
  );
}

function PersonalSourceSheetBody({
  dismiss,
  children,
}: {
  readonly dismiss: () => void;
  readonly children: ReactNode;
}) {
  const insets = useSafeAreaInsets();
  // UIKit presentation and swipe policy stay fixed, but the sheet's own
  // viewport and mounted axis decide where Close belongs.
  const rail = useRetainedMeasuredModalRail(insets, true);
  const { occupiedShort } = useModalCompactActionLane();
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
          {rail || occupiedShort ? (
            <PageHeading
              style={styles.heading}
              testID="ai-feature-source-heading"
            >
              {t('ragConversation.tool.sourceKind.personalRecord')}
            </PageHeading>
          ) : (
            <FloatingModalActionHeader
              label={navigationText.close.accessibilityLabel}
              onPress={dismiss}
              testID="conversation-personal-source-close"
              gutter={0}
            >
              <PageHeading
                style={styles.heading}
                testID="ai-feature-source-heading"
              >
                {t('ragConversation.tool.sourceKind.personalRecord')}
              </PageHeading>
            </FloatingModalActionHeader>
          )}
          <NavigationPrimaryActionContext.Provider value={null}>
            {children}
          </NavigationPrimaryActionContext.Provider>
        </View>
      </SafeAreaView>
    </View>
  );
}

export function PersonalSourceSheetStatus({
  unavailable,
  onLayout,
}: {
  readonly unavailable: boolean;
  readonly onLayout?: () => void;
}) {
  return (
    <View
      testID={onLayout ? 'ai-feature-source-detail' : undefined}
      onLayout={onLayout}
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
