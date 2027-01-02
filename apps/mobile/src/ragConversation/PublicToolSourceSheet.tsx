import { useMemo } from 'react';
import { ModalShortRailCloseEscape } from '../layout/ModalShortRailCloseEscape';
import { useMeasuredModalShortCloseContent } from '../layout/useMeasuredModalShortCloseContent';
import type { SourceOpenTiming } from '../providers/sourceOpenDiagnostic';
import { navigationText } from '../i18n/navigation';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';
import { useMeasuredSurfaceInsets } from '../navigation/MeasuredNavigationSurface';
import {
  MeasuredModalCloseButton,
  MeasuredModalGeometry,
  useMeasuredModalClosePlacement,
  useMeasuredModalPresentation,
} from '../layout/MeasuredModalRail';
import { AppText } from '../layout/AppText';
import {
  FloatingTopActionHost,
  topCloseAction,
} from '../layout/FloatingTopActionHost';
import { PageTitleText } from '../layout/PageTitleText';
import { pageHeadingStyles } from '../layout/pageHeadingPresentation';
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
  const insets = useMeasuredSurfaceInsets();
  const {
    rail,
    showCompactClose,
    recoverClose,
    activateCompactClose,
    activateRailEscape,
    activateAccessibilityEscape,
  } = useMeasuredModalClosePlacement(appSpacing.xxl, close, fullWindow, {
    testID: 'public-tool-source-close',
    label: navigationText.close.accessibilityLabel,
    allowEscape: fullWindow,
  });
  const label = navigationText.close.accessibilityLabel;
  const closeAction = topCloseAction(
    'page:public-source-close',
    'public-tool-source-close',
    label,
  );
  const contentKey = useMemo(
    () => ({ state, destination, suffix }),
    [state, destination, suffix],
  );
  const content = useMeasuredModalShortCloseContent(recoverClose, contentKey);
  const heading = (
    <PageTitleText style={styles.title}>
      {destination}
      {suffix}
    </PageTitleText>
  );
  return (
    <View
      style={styles.window}
      ref={content.root}
      onLayout={recoverClose ? content.invalidate : undefined}
      accessibilityViewIsModal
      onAccessibilityEscape={activateAccessibilityEscape}
    >
      <FloatingTopActionHost
        actions={showCompactClose ? [closeAction] : []}
        onAction={activateCompactClose}
      >
        <ScrollView
          style={showCompactClose && { marginTop: insets.top }}
          ref={content.scroll}
          onLayout={recoverClose ? content.invalidate : undefined}
          onContentSizeChange={recoverClose ? content.invalidate : undefined}
          onScroll={recoverClose ? content.onScroll : undefined}
          bounces={recoverClose ? false : undefined}
          contentContainerStyle={[
            styles.content,
            // Measure this same inner body's actual occupied content when Close
            // needs a free point, not the viewport's decorative fill.
            !recoverClose && styles.fill,
            fullWindow && {
              paddingTop: Math.max(insets.top, appSpacing.xxl),
              paddingBottom: Math.max(insets.bottom, appSpacing.xxl),
            },
            !fullWindow && !rail && { paddingTop: appSpacing.lg },
            rail?.content,
            showCompactClose && {
              paddingTop: pageHeadingStyles.inset.paddingTop,
              paddingLeft: appSpacing.xxl + insets.left,
              paddingRight: appSpacing.xxl + insets.right,
            },
          ]}
        >
          {heading}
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
      </FloatingTopActionHost>
      {recoverClose && content.clearance && (
        <ModalShortRailCloseEscape
          action={closeAction}
          onClose={activateRailEscape}
          ownedSide={rail?.rail.side}
          ownedAxis={rail?.rail.ownedAxis}
          testID="public-tool-source-close-escape"
          contentClearance={content.clearance}
        />
      )}
      {rail && <MeasuredModalCloseButton measurement={rail} />}
    </View>
  );
}

const styles = StyleSheet.create({
  window: { flex: 1, backgroundColor: appColors.background },
  content: {
    padding: appSpacing.xxl,
    gap: appSpacing.lg,
    backgroundColor: appColors.background,
  },
  fill: { flexGrow: 1 },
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
