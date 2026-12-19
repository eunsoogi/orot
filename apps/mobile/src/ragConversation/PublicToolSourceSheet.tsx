import type { SourceOpenTiming } from '../providers/sourceOpenDiagnostic';
import { navigationText } from '../i18n/navigation';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';
import {
  SafeAreaView,
  useSafeAreaInsets,
} from 'react-native-safe-area-context';
import {
  MeasuredModalCloseButton,
  MeasuredModalGeometry,
  useMeasuredModalClosePlacement,
  useMeasuredModalPresentation,
} from '../layout/MeasuredModalRail';
import { AppText } from '../layout/AppText';
import { FloatingModalActionHeader } from '../layout/FloatingModalActionHeader';
import { appColors } from '../layout/appColors';
import { NavigationModal } from '../navigation/NavigationModal';
import { t } from '../i18n';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes } from '../layout/appTypography';

export type PublicToolSourceChoice = {
  readonly title: string;
  readonly url: string;
};
export type PublicToolSourceSheetState = {
  readonly timing?: SourceOpenTiming;
  readonly onPresented?: () => void;
  readonly key: string;
  readonly choices?: readonly PublicToolSourceChoice[];
  readonly failed?: boolean;
  readonly opening?: boolean;
};

/** The sheet opens before I/O and never displays an unverified URL. */
export function PublicToolSourceSheet({
  state,
  destination,
  showSourceSuffix = true,
  close,
  open,
}: {
  readonly state: PublicToolSourceSheetState | null;
  readonly destination: string;
  readonly showSourceSuffix?: boolean;
  readonly close: () => void;
  readonly open: (choice: PublicToolSourceChoice) => void;
}) {
  const sourceLabel = t('ragConversation.tool.sources');
  const suffix = showSourceSuffix ? ` ${sourceLabel}` : '';
  const { fullWindow, modalProps } = useMeasuredModalPresentation();
  return (
    <NavigationModal
      visible={state !== null}
      {...modalProps}
      allowSwipeDismissal={!fullWindow}
      onRequestClose={close}
      onShow={() => {
        state?.timing?.mark('source_open_public_show');
        state?.onPresented?.();
      }}
      testID="conversation-public-tool-source-sheet"
    >
      {state ? (
        <MeasuredModalGeometry>
          <PublicToolSourceSheetBody
            state={state}
            destination={destination}
            suffix={suffix}
            fullWindow={fullWindow}
            close={close}
            open={open}
          />
        </MeasuredModalGeometry>
      ) : null}
    </NavigationModal>
  );
}

function PublicToolSourceSheetBody({
  state,
  destination,
  suffix,
  fullWindow,
  close,
  open,
}: {
  readonly state: PublicToolSourceSheetState;
  readonly destination: string;
  readonly suffix: string;
  readonly fullWindow: boolean;
  readonly close: () => void;
  readonly open: (choice: PublicToolSourceChoice) => void;
}) {
  const insets = useSafeAreaInsets();
  const { rail, showCompactClose } = useMeasuredModalClosePlacement(
    appSpacing.xxl,
  );
  const heading = (
    <AppText accessibilityRole="header" style={styles.title}>
      {destination}
      {suffix}
    </AppText>
  );
  return (
    <View
      style={styles.window}
      accessibilityViewIsModal
      onAccessibilityEscape={close}
    >
      {showCompactClose && (
        <SafeAreaView edges={['top', 'left', 'right']}>
          <FloatingModalActionHeader
            label={navigationText.close.accessibilityLabel}
            onPress={close}
            gutter={appSpacing.xxl}
            leadingGutter={appSpacing.xxl}
            testID="public-tool-source-close"
          >
            {heading}
          </FloatingModalActionHeader>
        </SafeAreaView>
      )}
      <ScrollView
        contentContainerStyle={[
          styles.content,
          fullWindow && {
            paddingTop: showCompactClose
              ? appSpacing.lg
              : Math.max(insets.top, appSpacing.xxl),
            paddingBottom: Math.max(insets.bottom, appSpacing.xxl),
          },
          !fullWindow && !rail && { paddingTop: appSpacing.lg },
          rail?.content,
        ]}
      >
        {!showCompactClose && heading}
        {state.failed ? (
          <AppText accessibilityRole="alert">
            {t('ragConversation.tool.sourceUnavailable')}
          </AppText>
        ) : !state.choices ? (
          <>
            <ActivityIndicator accessible accessibilityRole="progressbar" />
            <AppText accessibilityLiveRegion="polite">
              {t('ragConversation.tool.verifyingSource')}
            </AppText>
          </>
        ) : (
          state.choices.map((choice, i) => (
            <Pressable
              accessibilityRole="link"
              accessibilityLabel={t('ragConversation.tool.openWebSource', {
                title: choice.title,
              })}
              accessibilityState={{
                busy: state.opening,
                disabled: state.opening,
              }}
              key={choice.url + ':' + i}
              disabled={state.opening}
              style={styles.link}
              onPress={() => open(choice)}
              onLayout={
                i === 0
                  ? () => state.timing?.mark('source_open_public_ready')
                  : undefined
              }
            >
              <AppText style={styles.linkLabel}>{choice.title}</AppText>
            </Pressable>
          ))
        )}
      </ScrollView>
      {rail && (
        <MeasuredModalCloseButton
          measurement={rail}
          close={close}
          label={navigationText.close.accessibilityLabel}
          testID="public-tool-source-close"
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  window: { flex: 1, backgroundColor: appColors.background },
  content: {
    padding: appSpacing.xxl,
    gap: appSpacing.lg,
    flexGrow: 1,
    backgroundColor: appColors.background,
  },
  title: {
    fontSize: appFontSizes.title1,
    fontWeight: '700',
    color: appColors.text,
  },
  link: {
    minHeight: 44,
    justifyContent: 'center',
    paddingVertical: appSpacing.sm,
  },
  linkLabel: { color: appColors.primaryText },
});
