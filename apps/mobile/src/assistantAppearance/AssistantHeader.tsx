import { subscribeToAppStateChanges } from '../appEntry/appForeground';
import { useEffect, useRef, useState } from 'react';
import { useIsFocused } from '@react-navigation/native';
import {
  AccessibilityInfo,
  AppState,
  Pressable,
  StyleSheet,
  View,
  type LayoutChangeEvent,
} from 'react-native';
import { ComposerGlassBackground } from '../ragConversation/ComposerGlassBackground';
import { AppText } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { t } from '../i18n';
import type { ConversationSession } from '../ragConversation/conversationSessionTypes';
import { AvatarSymbol } from './AppearanceEditor';
import { defaultAssistantName } from './appearance';
import {
  assistantProfileArtworkSize,
  assistantProfileHorizontalInset,
  assistantProfileMaximumWidth,
  assistantProfileMinimumHeight,
} from './assistantProfileGeometry';
import { useAssistantAppearance } from './AssistantAppearanceProvider';
import { appSpacing } from '../layout/appSpacing';
import { appRadii } from '../layout/appRadii';
import { appFontSizes } from '../layout/appTypography';

const stages = {
  preparing: 'assistantAppearance.preparing',
  waiting: 'assistantAppearance.waiting',
  records: 'assistantAppearance.records',
  literature: 'assistantAppearance.literature',
  streaming: 'assistantAppearance.streaming',
  cancelling: 'assistantAppearance.cancelling',
} as const;

export function activityLabel(session: ConversationSession): string | null {
  const activity = session.requestActivity;
  return activity &&
    activity.sessionId === session.id &&
    activity.requestId === session.pendingMessage?.id
    ? t(stages[activity.stage])
    : null;
}

export function AssistantHeader({
  session,
  status,
  showStatusText = true,
  editable = true,
  visualLift = 0,
  onLayout,
}: {
  session: ConversationSession;
  status?: string | null;
  showStatusText?: boolean;
  editable?: boolean;
  visualLift?: number;
  onLayout?: (event: LayoutChangeEvent) => void;
}) {
  const appearance = useAssistantAppearance();
  return appearance ? (
    <ActiveAssistantHeader
      session={session}
      appearance={appearance}
      status={status}
      showStatusText={showStatusText}
      editable={editable}
      visualLift={visualLift}
      onLayout={onLayout}
    />
  ) : null;
}

/** Show and announce only the activity owned by the displayed session and request. */
function ActiveAssistantHeader({
  session,
  appearance,
  status,
  showStatusText,
  editable,
  visualLift,
  onLayout,
}: {
  session: ConversationSession;
  status?: string | null;
  showStatusText: boolean;
  editable: boolean;
  visualLift: number;
  onLayout?: (event: LayoutChangeEvent) => void;
  appearance: NonNullable<ReturnType<typeof useAssistantAppearance>>;
}) {
  const focused = useIsFocused();
  const [foreground, setForeground] = useState(
    AppState.currentState === 'active',
  );
  useEffect(() => {
    const subscription = subscribeToAppStateChanges(state =>
      setForeground(state === 'active'),
    );
    return () => subscription.remove();
  }, []);
  const activity = session.requestActivity;
  // An explicit voice phase owns this one subtitle instead of duplicating request progress.
  const stage = status === undefined ? activityLabel(session) : status;
  const announced = useRef('');
  useEffect(() => {
    const identity =
      stage && appearance.ready && focused && foreground
        ? `${session.id}:${activity?.requestId ?? 'voice'}:${stage}`
        : '';
    if (identity && identity !== announced.current)
      AccessibilityInfo.announceForAccessibility(stage!);
    announced.current = identity;
  }, [activity, stage, session.id, appearance.ready, focused, foreground]);
  // Move only appearance, never the existing Pressable or its layout reservation.
  const visualPosition =
    visualLift > 0 ? { transform: [{ translateY: -visualLift }] } : undefined;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[
        appearance.value.name ?? defaultAssistantName,
        stage,
        t('assistantAppearance.title'),
      ]
        .filter(Boolean)
        .join(', ')}
      // Full-screen voice must end before opening identity settings.
      disabled={!editable}
      accessibilityState={{ disabled: !editable }}
      onPress={appearance.edit}
      onLayout={onLayout}
      style={styles.container}
      testID="assistant-floating-identity"
    >
      <View
        pointerEvents="none"
        style={[styles.avatar, visualPosition]}
        testID="assistant-profile-artwork"
      >
        <AvatarSymbol
          avatar={appearance.value.avatar}
          size={assistantProfileArtworkSize}
        />
      </View>
      <View
        pointerEvents="none"
        style={[styles.identity, visualPosition]}
        testID="assistant-profile-label"
      >
        <ComposerGlassBackground />
        <AppText style={styles.name}>
          {appearance.value.name ?? defaultAssistantName}
        </AppText>
        {/* Reuse the bounded, localized phase; never render tool arguments here. */}
        {stage && showStatusText ? (
          <AppText style={styles.activity} testID="assistant-current-activity">
            {stage}
          </AppText>
        ) : null}
      </View>
    </Pressable>
  );
}
const styles = StyleSheet.create({
  container: {
    minHeight: assistantProfileMinimumHeight,
    flexDirection: 'column',
    alignItems: 'center',
    gap: 0,
    maxWidth: assistantProfileMaximumWidth,
    paddingHorizontal: assistantProfileHorizontalInset,
    paddingVertical: 0,
  },
  avatar: {
    height: assistantProfileArtworkSize,
    width: assistantProfileArtworkSize,
    alignItems: 'center',
    justifyContent: 'center',
  },
  identity: {
    minHeight: 36,
    minWidth: 44,
    paddingHorizontal: appSpacing.cozy,
    paddingVertical: appSpacing.sm,
    borderRadius: appRadii.xl,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  name: { color: appColors.text, fontWeight: '700', textAlign: 'center' },
  activity: {
    color: appColors.secondary,
    fontSize: appFontSizes.footnote,
    textAlign: 'center',
    marginTop: appSpacing.xs,
  },
});
