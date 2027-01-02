import { useEffect, useRef, useState } from 'react';
import {
  subscribeLocalDataClear,
  subscribeConversationSourceDeletion,
} from '../storage/localDataClearEvents';
import { AppState, Pressable, StyleSheet, View } from 'react-native';
import { useAssistantAppearance } from '../assistantAppearance/AssistantAppearanceProvider';
import { defaultAssistantName } from '../assistantAppearance/appearance';
import { joinObservedCaptionLines } from '../voiceConversation/observedVoiceCaptions';
import { AppText } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { t } from '../i18n';
import type { createConversationRetentionReadActions } from './conversationRetentionReadActions';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes } from '../layout/appTypography';

type Quote = NonNullable<
  Awaited<
    ReturnType<
      ReturnType<
        typeof createConversationRetentionReadActions
      >['readExplicitPriorVoiceContext']
    >
  >
>;
export type ReadObservedVoiceQuote = (
  signal: AbortSignal,
) => Promise<Quote | undefined>;

/** Shows the saved captions of one call: the same joined text that later
 * model input receives. Opening it never changes the composer. */
export function ConversationObservedVoiceQuote({
  read,
}: {
  readonly read: ReadObservedVoiceQuote;
}) {
  const appearance = useAssistantAppearance();
  const assistantName = appearance?.value?.name ?? defaultAssistantName;
  const active = useRef<AbortController | null>(null);
  const [state, setState] = useState<Quote | 'loading' | 'unavailable' | null>(
    null,
  );
  useEffect(() => {
    const reset = () => {
      active.current?.abort();
      active.current = null;
    };
    const retire = () => {
      reset();
      setState(null);
    };
    // Lock and app phase keep the shown quote and any pending read; only a
    // real local data clear or source deletion withdraws it.
    const clear = subscribeLocalDataClear(retire);
    const remove = subscribeConversationSourceDeletion(retire);
    return () => {
      reset();
      clear();
      remove();
    };
  }, []);
  const toggle = () => {
    if (AppState.currentState !== 'active') return;
    active.current?.abort();
    active.current = null;
    if (state) {
      setState(null);
      return;
    }
    const controller = new AbortController();
    active.current = controller;
    setState('loading');
    read(controller.signal)
      .then(quote => {
        if (!controller.signal.aborted) setState(quote ?? 'unavailable');
      })
      .catch(() => {
        if (!controller.signal.aborted) setState('unavailable');
      });
  };
  return (
    <View style={styles.rows}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: state !== null }}
        onPress={toggle}
        hitSlop={8}
      >
        <AppText style={styles.action}>
          {t(
            state
              ? 'ragConversation.voice.hideObservedCaptions'
              : 'ragConversation.voice.showObservedCaptions',
          )}
        </AppText>
      </Pressable>
      {state === 'loading' ? (
        <AppText>{t('ragConversation.voice.loadingObservedCaptions')}</AppText>
      ) : null}
      {state === 'unavailable' ? (
        <AppText>
          {t('ragConversation.voice.unavailableObservedCaptions')}
        </AppText>
      ) : null}
      {state && typeof state === 'object' ? (
        <View testID="conversation-observed-voice-caption-body">
          <AppText style={styles.notice}>
            {t('ragConversation.voice.observedCaptionsNotice')}
          </AppText>
          {joinObservedCaptionLines(state.lines).map(line => (
            <AppText key={line.order}>
              {line.role === 'user'
                ? t('ragConversation.voice.observedUser')
                : assistantName}
              : {line.text}
            </AppText>
          ))}
          {state.truncated ? (
            <AppText style={styles.notice}>
              {t('ragConversation.voice.observedCaptionsTruncated')}
            </AppText>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  rows: { gap: appSpacing.tight },
  action: { color: appColors.text, fontWeight: '600' },
  notice: { color: appColors.secondary, fontSize: appFontSizes.footnote },
});
