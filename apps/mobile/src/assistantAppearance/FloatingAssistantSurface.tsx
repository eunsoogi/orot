import { useCallback, useEffect, useState, type ReactNode } from 'react';
import {
  StyleSheet,
  View,
  useWindowDimensions,
  type LayoutChangeEvent,
} from 'react-native';
import { useNavigationContentFrame } from '../navigation/navigationContentFrame';
import type { ConversationSession } from '../ragConversation/conversationSessionTypes';
import { useAssistantAppearance } from './AssistantAppearanceProvider';
import { useFloatingSettingsLayout } from '../layout/floatingSettingsInset';
import { TitleBlurSurface } from '../layout/TitleBlurSurface';
import { FloatingIdentityInset } from './FloatingIdentityInset';
import {
  assistantProfileMaximumWidth,
  assistantProfileMinimumWidth,
  centeredProfileBelowGear,
  clearMeasuredProfileOcclusion,
} from './assistantProfileGeometry';
import { AssistantHeader } from './AssistantHeader';
import { appSpacing } from '../layout/appSpacing';
import { focusedContentColumn } from '../layout/reportReadingLayout';

// The title blur feathers into the transcript; its Reduce Transparency
// fallback ends at the profile edge and never covers the reply or rows.
// Its width spans the whole window, behind any column or rail beside it.
const profileMaterialReach = 40;

/** Keep the floating hit target and transcript inset within the safe adaptive content panel. */
export function FloatingAssistantSurface({
  session,
  hideIdentity = false,
  children,
  identityWidth,
  profileVisualLift = 0,
  profileStatus,
  showProfileStatusText = true,
  bottomViewportClearance = 0,
  reply,
  replyBottomClearance,
  onReplyViewport,
  interactiveReply = false,
}: {
  session: ConversationSession;
  hideIdentity?: boolean;
  children: ReactNode;
  identityWidth?: number;
  profileVisualLift?: number;
  profileStatus?: string;
  showProfileStatusText?: boolean;
  bottomViewportClearance?: number;
  reply?: ReactNode;
  replyBottomClearance?: number | null;
  onReplyViewport?: (height: number | null) => void;
  interactiveReply?: boolean;
}) {
  const [titleHeight, setTitleHeight] = useState(0);
  const [profileSize, setProfileSize] = useState<{
    width: number;
    height: number;
  }>();
  const measureProfile = useCallback(
    ({ nativeEvent: { layout } }: LayoutChangeEvent) => {
      const { width, height } = layout;
      setProfileSize(previous =>
        previous?.width === width && previous.height === height
          ? previous
          : { width, height },
      );
    },
    [],
  );
  const [surfaceHeight, setSurfaceHeight] = useState(0);
  const appearance = useAssistantAppearance();
  const frame = useNavigationContentFrame();
  const gear = useFloatingSettingsLayout();
  const topIndicator = frame?.systemIndicatorAtTop;
  const { width } = useWindowDimensions();
  const contentWidth = frame?.availableContentFrame.width ?? width;
  const identityLane = Math.min(contentWidth, identityWidth ?? contentWidth);
  // The profile and reply share the same center. If the gear is close,
  // shorten both sides of the interactive lane instead of shifting its axis.
  const profileWidth = Math.min(assistantProfileMaximumWidth, identityLane);
  const existingTrailing =
    contentWidth - identityLane + (identityLane - profileWidth) / 2;
  const profileShortfall = Math.max(0, gear.inset - existingTrailing);
  const centeredProfileWidth = Math.max(0, profileWidth - 2 * profileShortfall);
  const lift = Math.max(0, profileVisualLift);
  const fallback =
    profileShortfall > 0 &&
    centeredProfileWidth < assistantProfileMinimumWidth &&
    gear.clearBelow !== undefined
      ? centeredProfileBelowGear(
          identityWidth === undefined ? frame : null,
          profileWidth,
          Math.max(
            topIndicator ? 0 : appSpacing.sm,
            gear.clearBelow > 0 ? gear.clearBelow + lift : 0,
          ),
          lift,
        )
      : undefined;
  // Use the identity's own bounds, not the title frame which includes this padding.
  const profileTop = fallback
    ? clearMeasuredProfileOcclusion(
        identityWidth === undefined ? frame : null,
        fallback,
        profileSize,
        lift,
      )
    : undefined;
  const reservedHeight = !hideIdentity && appearance?.ready ? titleHeight : 0;
  useEffect(() => {
    onReplyViewport?.(
      surfaceHeight > 0 && reservedHeight > 0 && replyBottomClearance != null
        ? Math.max(0, surfaceHeight - reservedHeight - replyBottomClearance)
        : null,
    );
  }, [onReplyViewport, replyBottomClearance, reservedHeight, surfaceHeight]);
  return (
    <View
      style={[
        styles.surface,
        bottomViewportClearance > 0 && {
          marginBottom: bottomViewportClearance,
        },
      ]}
      testID="assistant-floating-surface"
      onLayout={
        onReplyViewport
          ? event => setSurfaceHeight(event.nativeEvent.layout.height)
          : undefined
      }
    >
      <FloatingIdentityInset.Provider value={reservedHeight}>
        {children}
      </FloatingIdentityInset.Provider>
      {appearance?.ready ? (
        <View
          pointerEvents="box-none"
          style={[
            styles.overlay,
            hideIdentity && styles.hidden,
            identityWidth !== undefined && {
              width: identityWidth,
              right: undefined,
            },
          ]}
          testID="assistant-floating-overlay"
        >
          <TitleBlurSurface
            style={[
              styles.profile,
              topIndicator && styles.profileAtSystemTop,
              profileTop !== undefined && { paddingTop: profileTop },
            ]}
            testID="assistant-floating-profile-frame"
            materialFrameTestID="assistant-floating-profile-material-frame"
            materialTestID="assistant-floating-profile-material"
            initialHeight={0}
            reach={profileMaterialReach}
            solidBottomInset={profileMaterialReach}
            onLayout={event => setTitleHeight(event.nativeEvent.layout.height)}
          >
            {/* Constrain interactive content, not the passive window-edge blur. */}
            <View
              pointerEvents="box-none"
              style={[
                styles.profileColumn,
                profileShortfall > 0 && {
                  maxWidth: fallback?.width ?? centeredProfileWidth,
                },
              ]}
              testID="assistant-profile-content-column"
            >
              <AssistantHeader
                session={session}
                status={profileStatus}
                showStatusText={showProfileStatusText}
                visualLift={profileVisualLift}
                onLayout={measureProfile}
              />
            </View>
          </TitleBlurSurface>
          {reply ? (
            <View
              pointerEvents={interactiveReply ? 'box-none' : 'none'}
              style={styles.replyAccessory}
              testID="assistant-floating-reply-accessory"
            >
              {reply}
            </View>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}
const styles = StyleSheet.create({
  hidden: { display: 'none' },
  surface: { flex: 1, minHeight: 0 },
  overlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    alignItems: 'center',
    zIndex: 1,
  },
  profile: {
    alignSelf: 'stretch',
    alignItems: 'center',
    paddingHorizontal: appSpacing.lg,
    paddingTop: appSpacing.sm,
    paddingBottom: appSpacing.sm,
  },
  // Normal flow in the floating shell follows the live profile on the same
  // layout pass, including wrapped names and changing activity subtitles.
  // Only the profile above owns the transcript inset.
  replyAccessory: {
    alignSelf: 'stretch',
    marginHorizontal: appSpacing.lg,
    alignItems: 'center',
  },
  profileColumn: { ...focusedContentColumn, alignItems: 'center' },
  profileAtSystemTop: { paddingTop: 0 },
});
