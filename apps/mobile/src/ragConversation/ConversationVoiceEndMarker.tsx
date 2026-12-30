import {
  Pressable,
  StyleSheet,
  View,
  DynamicColorIOS,
  Platform,
} from 'react-native';
import {
  ConversationObservedVoiceQuote,
  type ReadObservedVoiceQuote,
} from './ConversationObservedVoiceQuote';
import { ConversationChangeRows } from './ConversationChangeRows';
import { useShownChanges } from './ConversationChangesProvider';
import { t } from '../i18n';
import { conversationDeletionCopy as copy } from '../i18n/conversationDeletionKo';
import { AppSymbol } from '../layout/AppSymbol';
import { AppText } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import type { VoiceEndTaskCard } from '../storage/conversationTaskCardCodec';
import type { VoiceCallDeletionTarget } from '../storage/voiceCallDeletion';
import { useConversationDeletionHandlers } from './ConversationDeletionContext';
import { appRadii } from '../layout/appRadii';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes } from '../layout/appTypography';

/** A local timeline marker, not a user or assistant message. An exact local caption read is optional. */
export function ConversationVoiceEndMarker({
  task,
  readObserved,
  deleteTarget,
  changesOf,
}: {
  /** The marker, which holds what the call changed for the person. */
  readonly changesOf?: string;
  readonly readObserved?: ReadObservedVoiceQuote;
  readonly task: VoiceEndTaskCard;
  readonly deleteTarget?: VoiceCallDeletionTarget;
}) {
  const handlers = useConversationDeletionHandlers();
  const canDeleteCall = Boolean(deleteTarget && handlers?.onDeleteCall);
  const canDeleteSession = Boolean(
    deleteTarget && handlers?.onRequestDeleteSession,
  );
  const shown = useShownChanges();
  const changed = Boolean(changesOf && shown?.lines.get(changesOf)?.length);
  const hasActions = canDeleteCall || canDeleteSession;
  const title = t('ragConversation.voice.endCall');
  const duration = t('ragConversation.voice.endedDuration', {
    minutes: Math.floor(task.durationSeconds / 60),
    seconds: task.durationSeconds % 60,
  });
  return (
    <View
      accessible={!readObserved && !hasActions && !changed}
      accessibilityRole={
        readObserved || hasActions || changed ? undefined : 'text'
      }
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
        <ConversationChangeRows requestId={changesOf} />
        {hasActions && deleteTarget ? (
          <View style={styles.actions}>
            {canDeleteCall ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={copy.callAction}
                testID={`conversation-call-delete-${deleteTarget.id}`}
                hitSlop={8}
                onPress={() => handlers?.onDeleteCall?.(deleteTarget)}
                style={styles.action}
              >
                <AppText style={styles.actionText}>{copy.callAction}</AppText>
              </Pressable>
            ) : null}
            {canDeleteSession ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={copy.sessionAction}
                testID={`conversation-call-session-delete-${deleteTarget.id}`}
                hitSlop={8}
                onPress={() =>
                  handlers?.onRequestDeleteSession?.(deleteTarget.sessionId)
                }
                style={styles.action}
              >
                <AppText style={styles.actionText}>
                  {copy.sessionAction}
                </AppText>
              </Pressable>
            ) : null}
          </View>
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
  actions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: appSpacing.sm,
    marginTop: appSpacing.xs,
  },
  action: {
    minHeight: 44,
    minWidth: 44,
    justifyContent: 'center',
    paddingVertical: appSpacing.xs,
  },
  actionText: {
    color: appColors.danger,
    fontSize: appFontSizes.caption,
    fontWeight: '600',
  },
});
