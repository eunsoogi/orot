import { useRef, type ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppSymbol } from '../../layout/AppSymbol';
import {
  MeasuredModalGeometry,
  useMeasuredModalCloseRail,
  useMeasuredModalPresentation,
} from '../../layout/MeasuredModalRail';
import { NavigationModal } from '../../navigation/NavigationModal';
import { NavigationPrimaryActionContext } from '../../navigation/useNavigationPrimaryAction';
import { AppText } from '../../layout/AppText';
import { appColors } from '../../layout/appColors';
import { navigationText } from '../../i18n/navigation';
import { t } from '../../i18n';
import { appSpacing } from '../../layout/appSpacing';
import { appFontSizes } from '../../layout/appTypography';
import { appRadii } from '../../layout/appRadii';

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
        <PersonalSourceSheetBody dismiss={dismiss} fullWindow={fullWindow}>
          {children}
        </PersonalSourceSheetBody>
      </MeasuredModalGeometry>
    </NavigationModal>
  );
}

function PersonalSourceSheetBody({
  dismiss,
  fullWindow,
  children,
}: {
  readonly dismiss: () => void;
  readonly fullWindow: boolean;
  readonly children: ReactNode;
}) {
  const insets = useSafeAreaInsets();
  const rail = useMeasuredModalCloseRail(appSpacing.xxl, fullWindow);
  const control = (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={navigationText.close.accessibilityLabel}
      onAccessibilityEscape={dismiss}
      onPress={dismiss}
      style={[styles.dismissControl, rail?.control]}
      testID="conversation-personal-source-close"
    >
      {fullWindow ? (
        <AppSymbol name="xmark" size={20} />
      ) : (
        // UIKit still owns compact drag dismissal; RN renders only this cue.
        <View
          accessible={false}
          pointerEvents="none"
          style={styles.grabber}
          testID="conversation-personal-source-grabber"
        />
      )}
    </Pressable>
  );
  return (
    <View style={styles.window} accessibilityViewIsModal>
      <View
        style={[
          styles.shell,
          fullWindow && {
            paddingTop: insets.top,
            paddingBottom: insets.bottom,
          },
          rail?.content,
        ]}
      >
        <View>
          {!rail && control}
          <AppText
            accessibilityRole="header"
            style={styles.title}
            testID="ai-feature-source-heading"
          >
            {t('ragConversation.tool.sourceKind.personalRecord')}
          </AppText>
        </View>
        <NavigationPrimaryActionContext.Provider value={null}>
          {children}
        </NavigationPrimaryActionContext.Provider>
      </View>
      {rail && control}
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
  shell: {
    flex: 1,
    backgroundColor: appColors.background,
    paddingHorizontal: appSpacing.xxl,
    gap: appSpacing.lg,
  },
  dismissControl: {
    alignSelf: 'center',
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  grabber: {
    width: 36,
    height: 5,
    borderRadius: appRadii.full,
    backgroundColor: appColors.secondary,
  },
  title: {
    fontSize: appFontSizes.title1,
    fontWeight: '700',
    color: appColors.text,
  },
  status: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: appSpacing.compact,
  },
  message: { flexShrink: 1, color: appColors.secondary },
});
