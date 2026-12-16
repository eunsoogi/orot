import { voiceConversationScreenStyles as styles } from './voiceConversationScreenStyles';
import { NavigationModal } from '../navigation/NavigationModal';
import { Fragment, type ComponentProps, type ReactNode, type Ref } from 'react';
import { useCallStatusFocus } from './LiveActionConfirmation';
import { Pressable, View } from 'react-native';
import SafeAreaLayout from '../layout/SafeAreaLayout';
import { AppText } from '../layout/AppText';
import { AppSymbol } from '../layout/AppSymbol';
import { appColors } from '../layout/appColors';
import { t } from '../i18n';
import type { VoicePhase } from './voiceTurn';
import { VoiceActivityIndicator } from './VoiceActivityIndicator';
import {
  fixedVoiceCallStyles,
  useFixedVoiceCallFrame,
  type FixedVoiceCallLayoutReader,
} from './useFixedVoiceCallFrame';
import {
  VoiceTranscriptViewport,
  type VoiceTranscriptLine,
} from './VoiceTranscriptViewport';

/** A consented voice session owns this surface; rendering alone never activates audio. */
export function VoiceConversationScreen({
  visible,
  phase,
  status,
  audioOwnerId,
  identity,
  pipeline,
  transcript,
  confirmation,
  onEnd,
  onDismiss,
  onMute,
  onResume,
  onFinish,
  onInterrupt,
  manualInterrupt = false,
  manualFinish = true,
  fixedLiveLayout = false,
  fixedLayoutReader,
  supportedOrientations,
}: {
  visible: boolean;
  phase: VoicePhase;
  status: string;
  audioOwnerId?: string;
  identity?: ReactNode | ((compact: boolean) => ReactNode);
  pipeline?: string | null;
  transcript?: readonly VoiceTranscriptLine[];
  confirmation?: ReactNode;
  onEnd: () => void;
  onDismiss?: () => void;
  onMute: () => void;
  onResume: () => void;
  onFinish: () => void;
  /** Only older bridges without automatic spoken interruption need this fallback. */
  manualInterrupt?: boolean;
  onInterrupt?: () => void;
  manualFinish?: boolean;
  fixedLiveLayout?: boolean;
  fixedLayoutReader?: Ref<FixedVoiceCallLayoutReader>;
  supportedOrientations?: ComponentProps<
    typeof NavigationModal
  >['supportedOrientations'];
}) {
  const statusFocus = useCallStatusFocus(visible, !!confirmation);
  const muted = phase === 'stopped' || phase === 'ended';
  const showSecondaryActions =
    !fixedLiveLayout || manualFinish || manualInterrupt;
  const layout = useFixedVoiceCallFrame(
    fixedLiveLayout,
    showSecondaryActions,
    fixedLayoutReader,
  );
  const { compact } = layout;
  const Focus = fixedLiveLayout ? View : Fragment;
  const action = (
    label: string,
    press: () => void,
    testID: string,
    danger = false,
    symbol?: string,
  ) => (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={press}
      style={
        symbol
          ? [styles.callAction, compact && fixedVoiceCallStyles.compactAction]
          : styles.button
      }
    >
      {symbol ? (
        <View
          style={[
            styles.controlDisc,
            compact && fixedVoiceCallStyles.compactDisc,
            danger && styles.end,
          ]}
        >
          <AppSymbol
            name={symbol}
            size={28}
            color={danger ? appColors.onDanger : appColors.text}
          />
        </View>
      ) : null}
      <AppText
        maxFontSizeMultiplier={fixedLiveLayout ? 2 : undefined}
        style={styles.label}
      >
        {label}
      </AppText>
    </Pressable>
  );
  const content = (
    <>
      <AppText maxFontSizeMultiplier={2} style={styles.note}>
        {manualFinish
          ? t('realtimeDisplay.deviceTitle')
          : t('realtimeDisplay.realtimeTitle')}
      </AppText>
      {confirmation ?? (
        <View
          style={[
            styles.center,
            compact && fixedVoiceCallStyles.compactCenter,
            layout.groupSpacing,
          ]}
        >
          <Focus {...layout.focusProps}>
            <View style={styles.identity}>
              {typeof identity === 'function' ? identity(compact) : identity}
            </View>
            <VoiceActivityIndicator
              visible={visible}
              phase={phase}
              callId={audioOwnerId}
            />
            <AppText
              // Geometry checks select the text host by ID because Fabric can repeat its label on a child.
              ref={statusFocus}
              testID="voice-call-status"
              accessibilityLiveRegion="polite"
              maxFontSizeMultiplier={fixedLiveLayout ? 2 : undefined}
              style={styles.status}
            >
              {muted ? t('ragConversation.voice.muted') : status}
            </AppText>
            {pipeline === null ? null : (
              <AppText maxFontSizeMultiplier={2} style={styles.note}>
                {pipeline ?? t('ragConversation.voice.localPipeline')}
              </AppText>
            )}
          </Focus>
          <VoiceTranscriptViewport
            lines={transcript ?? []}
            fitFixedFrame={fixedLiveLayout}
            onViewportLayout={
              fixedLiveLayout ? layout.onTranscriptLayout : undefined
            }
          />
        </View>
      )}
      {showSecondaryActions && (
        <View style={styles.actions}>
          {manualFinish &&
            phase === 'listening' &&
            action(
              t('ragConversation.voice.finish'),
              onFinish,
              'voice-call-finish',
            )}
          {manualInterrupt &&
            onInterrupt &&
            (phase === 'processing' || phase === 'speaking') &&
            action(
              t('ragConversation.voice.interrupt'),
              onInterrupt,
              'voice-call-interrupt',
            )}
        </View>
      )}
      <View
        style={[styles.actions, compact && fixedVoiceCallStyles.compactActions]}
      >
        {fixedLiveLayout && phase === 'ended'
          ? null
          : muted
            ? action(
                t('ragConversation.voice.resume'),
                onResume,
                'voice-call-resume',
                false,
                'mic',
              )
            : phase !== 'cleaning' &&
              phase !== 'error' &&
              action(
                t('ragConversation.voice.mute'),
                onMute,
                'voice-call-mute',
                false,
                'mic.slash',
              )}
        {action(
          t('ragConversation.voice.endCall'),
          onEnd,
          'voice-call-end',
          true,
          'phone.down.fill',
        )}
      </View>
    </>
  );
  return (
    <NavigationModal
      visible={visible}
      presentationStyle="fullScreen"
      supportedOrientations={supportedOrientations}
      onRequestClose={onEnd}
      onDismiss={onDismiss}
    >
      <SafeAreaLayout
        scrollable={!fixedLiveLayout}
        outerScrollIndicator
        scrollTestID="voice-call-screen"
        scrollContentStyle={styles.content}
      >
        {fixedLiveLayout ? (
          <View
            // Fabric can keep the ID while mounting children beside this view. The UIKit probe needs its subtree.
            collapsable={false}
            testID="voice-call-screen"
            style={layout.contentStyle}
            onLayout={layout.onLayout}
          >
            {content}
          </View>
        ) : (
          content
        )}
      </SafeAreaLayout>
    </NavigationModal>
  );
}
