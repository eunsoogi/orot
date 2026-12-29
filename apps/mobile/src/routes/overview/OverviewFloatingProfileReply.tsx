import type { ReactNode } from 'react';
import {
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  UIManager,
  View,
  requireNativeComponent,
  type ColorValue,
  type ViewProps,
} from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { t } from '../../i18n';
import { AppText } from '../../layout/AppText';
import { appColors } from '../../layout/appColors';
import { appSpacing } from '../../layout/appSpacing';
import { appTypography } from '../../layout/appTypography';
import { styles as conversationStyles } from '../../ragConversation/ConversationScreen.styles';

const replyGlassViewName = 'OverviewReplyGlassView';
type ReplyGlassProps = ViewProps & {
  fallbackFillColor: ColorValue;
  fallbackBorderColor: ColorValue;
};
let NativeReplyGlass: ReturnType<
  typeof requireNativeComponent<ReplyGlassProps>
>;

function getReplyGlass() {
  // requireNativeComponent can return a lazy host wrapper before a manager exists.
  if (
    Platform.OS !== 'ios' ||
    UIManager.hasViewManagerConfig?.(replyGlassViewName) !== true
  )
    return null;
  return (NativeReplyGlass ??=
    requireNativeComponent<ReplyGlassProps>(replyGlassViewName));
}

/** Preserve the historical assistant bubble without inserting a message row. */
export function OverviewFloatingProfileReply({
  text,
  error = false,
  floatingMaterial = false,
  bodyViewport,
  onContentHeight,
  scrollable = false,
  sources,
  onDismiss,
}: {
  text: string;
  error?: boolean;
  floatingMaterial?: boolean;
  bodyViewport?: number;
  onContentHeight?: (height: number) => void;
  scrollable?: boolean;
  sources?: ReactNode;
  onDismiss?: () => void;
}) {
  const Glass = floatingMaterial ? getReplyGlass() : null;
  const Body = onDismiss ? Pressable : View;
  const dismissibleError = Boolean(error && onDismiss);
  const body = (
    <Body
      testID="conversation-message-body"
      style={[
        styles.body,
        dismissibleError && styles.errorDismissBody,
        floatingMaterial && (Glass ? styles.unpaintedBody : styles.opaqueBody),
      ]}
      {...(onDismiss
        ? dismissibleError
          ? {
              onPress: onDismiss,
              // Keep the inner alert text and explicit close button independently accessible.
              accessible: false,
            }
          : {
              onPress: onDismiss,
              accessibilityRole: 'button' as const,
              accessibilityLabel: text,
              accessibilityHint: t('ragConversation.dismissFloatingReply'),
            }
        : {})}
    >
      <AppText
        accessible={onDismiss && !error ? false : undefined}
        accessibilityLabel={onDismiss && !error ? undefined : text}
        accessibilityRole={error ? 'alert' : undefined}
        style={[
          conversationStyles.messageText,
          error && conversationStyles.error,
          dismissibleError && styles.errorDismissText,
        ]}
        testID={error ? 'rag-conversation-error' : 'overview-assistant-reply'}
      >
        {text}
      </AppText>
      {dismissibleError ? (
        <Pressable
          onPress={onDismiss}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel={t('ragConversation.dismissError')}
          accessibilityHint={t('ragConversation.dismissFloatingReply')}
          style={styles.dismissButton}
          testID="overview-floating-error-dismiss"
        >
          <AppText style={styles.dismissLabel}>
            {t('ragConversation.closeNotice')}
          </AppText>
        </Pressable>
      ) : null}
    </Body>
  );
  // A citation is a separate control, never part of the reply-dismiss hit target.
  const content = (
    <>
      {body}
      {sources}
    </>
  );
  return (
    <View style={styles.reply} testID="overview-assistant-reply-bubble">
      {Glass ? (
        <Glass
          testID="overview-assistant-reply-glass"
          style={StyleSheet.absoluteFill}
          fallbackFillColor={appColors.surface}
          fallbackBorderColor={appColors.border}
          pointerEvents="none"
          accessible={false}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        />
      ) : null}
      <View
        accessible={false}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={styles.tail}
        testID="overview-assistant-reply-tail"
      >
        {Glass ? null : (
          <Svg width={replyTailWidth} height={replyTailHeight + 1}>
            {/* The extra painted point joins the body rim without changing measured clearance. */}
            <Path
              d="M 1,9 L 8,1 L 15,9 Z"
              fill={
                floatingMaterial ? appColors.surface : appColors.primarySoft
              }
            />
            <Path
              d="M 1,9 L 8,1 L 15,9"
              fill="none"
              stroke={
                floatingMaterial ? appColors.border : appColors.primaryText
              }
              strokeWidth={1}
              strokeLinejoin="round"
            />
          </Svg>
        )}
      </View>
      {bodyViewport === undefined ? (
        content
      ) : (
        <ScrollView
          testID="overview-profile-reply-scroll"
          style={[styles.boundedScroll, { maxHeight: bodyViewport }]}
          scrollEnabled={scrollable}
          pointerEvents={scrollable || onDismiss || sources ? 'auto' : 'none'}
          accessibilityElementsHidden={false}
          keyboardShouldPersistTaps="handled"
          onContentSizeChange={(_width, height) => onContentHeight?.(height)}
        >
          {content}
        </ScrollView>
      )}
    </View>
  );
}

const replyMargin = 4;
const replyTailHeight = 8;
const replyTailWidth = 16;
export const overviewReplyChrome = replyMargin + replyTailHeight;

const styles = StyleSheet.create({
  // Leave breathing room after the measured profile, including wrapped names.
  reply: {
    maxWidth: '85%',
    alignItems: 'stretch',
    marginTop: replyMargin,
  },
  body: {
    ...conversationStyles.assistantBody,
    ...conversationStyles.assistantBodyContent,
    backgroundColor: appColors.primarySoft,
    borderColor: appColors.primaryText,
    borderWidth: 1,
  },
  errorDismissBody: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: appSpacing.sm,
  },
  errorDismissText: { flex: 1 },
  dismissButton: {
    minWidth: 44,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: appSpacing.xs,
  },
  dismissLabel: {
    ...appTypography.subheadStrong,
    color: appColors.primaryText,
  },
  // Preserve the 1pt layout inset without painting a second body or seam over native glass.
  unpaintedBody: { backgroundColor: 'transparent', borderColor: 'transparent' },
  opaqueBody: {
    backgroundColor: appColors.surface,
    borderColor: appColors.border,
  },
  boundedScroll: { flexGrow: 0 },
  // The complete symmetric path has real layout bounds; its tip is the top
  // of this box rather than paint from a zero-height border.
  tail: {
    alignSelf: 'center',
    width: replyTailWidth,
    height: replyTailHeight,
    zIndex: 1,
  },
});
