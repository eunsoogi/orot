import { StyleSheet, View, DynamicColorIOS, Platform } from 'react-native';
import {
  ConversationObservedVoiceQuote,
  type ReadObservedVoiceQuote,
} from './ConversationObservedVoiceQuote';
import { t } from '../i18n';
import { AppSymbol } from '../layout/AppSymbol';
import { AppText } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import type { VoiceEndTaskCard } from '../storage/conversationTaskCardCodec';
import { appRadii } from '../layout/appRadii';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes } from '../layout/appTypography';

/** A local timeline marker, not a user or assistant message. An exact local caption read is optional. */
export function ConversationVoiceEndMarker({
  task,
  readObserved,
}: {
  readonly readObserved?: ReadObservedVoiceQuote;
  readonly task: VoiceEndTaskCard;
}) {
  const title = t('ragConversation.voice.endCall');
  const duration = t('ragConversation.voice.endedDuration', {
    minutes: Math.floor(task.durationSeconds / 60),
    seconds: task.durationSeconds % 60,
  });
  return (
    <View
      accessible={!readObserved}
      accessibilityRole="text"
      accessibilityLabel={`${title}, ${duration}`}
      testID="conversation-voice-end-marker"
      style={styles.card}
    >
      <AppSymbol name="waveform" size={24} color={appColors.text} />
      <View style={styles.copy}>
        <AppText style={styles.title}>{title}</AppText>
        <AppText style={styles.duration}>{duration}</AppText>
        {readObserved ? (
          <ConversationObservedVoiceQuote read={readObserved} />
        ) : null}
      </View>
    </View>
  );
}

// A cool light fill distinguishes the receipt from the canvas without a border.
/* eslint-disable orot-design/no-raw-color-literals -- Receipt fill has no appColors token yet. Measured text contrast on it passes WCAG AA: text 13.34:1 light / 13.90:1 dark, secondary 4.56:1 light / 6.65:1 dark. */
const background =
  Platform.OS === 'ios'
    ? DynamicColorIOS({ light: '#dae8fb', dark: '#252525' })
    : '#dae8fb';
/* eslint-enable orot-design/no-raw-color-literals */

const styles = StyleSheet.create({
  card: {
    alignSelf: 'stretch',
    alignItems: 'center',
    backgroundColor: background,
    borderRadius: appRadii.lg,
    flexDirection: 'row',
    gap: appSpacing.md,
    padding: appSpacing.lg,
  },
  copy: { flexShrink: 1, minWidth: 0, gap: appSpacing.xs },
  title: { fontSize: appFontSizes.body, fontWeight: '600' },
  duration: { color: appColors.secondary, fontSize: appFontSizes.footnote },
});
