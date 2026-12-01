import {
  Platform,
  ScrollView,
  StyleSheet,
  UIManager,
  View,
  requireNativeComponent,
  type ColorValue,
  type ViewProps,
} from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { AppText } from '../../layout/AppText';
import { appColors } from '../../layout/appColors';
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
}: {
  text: string;
  error?: boolean;
  floatingMaterial?: boolean;
  bodyViewport?: number;
  onContentHeight?: (height: number) => void;
  scrollable?: boolean;
}) {
  const Glass = floatingMaterial ? getReplyGlass() : null;
  const body = (
    <View
      testID="conversation-message-body"
      style={[
        styles.body,
        floatingMaterial && (Glass ? styles.unpaintedBody : styles.opaqueBody),
      ]}
    >
      <AppText
        accessibilityLabel={text}
        accessibilityRole={error ? 'alert' : undefined}
        style={[
          conversationStyles.messageText,
          error && conversationStyles.error,
        ]}
        testID={error ? 'rag-conversation-error' : 'overview-assistant-reply'}
      >
        {text}
      </AppText>
    </View>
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
        body
      ) : (
        <ScrollView
          testID="overview-profile-reply-scroll"
          style={[styles.boundedScroll, { maxHeight: bodyViewport }]}
          scrollEnabled={scrollable}
          pointerEvents={scrollable ? 'auto' : 'none'}
          accessibilityElementsHidden={false}
          keyboardShouldPersistTaps="handled"
          onContentSizeChange={(_width, height) => onContentHeight?.(height)}
        >
          {body}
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
    shadowColor: '#000000',
    shadowOpacity: 0.25,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 4 },
  },
  body: {
    ...conversationStyles.assistantBody,
    ...conversationStyles.assistantBodyContent,
    backgroundColor: appColors.primarySoft,
    borderColor: appColors.primaryText,
    borderWidth: 1,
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
