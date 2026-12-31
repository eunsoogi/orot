import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { AppState, StyleSheet, View } from 'react-native';
import { subscribeToAppStateChanges } from '../appEntry/appForeground';
import { AppButton } from '../layout/AppButton';
import { appSpacing } from '../layout/appSpacing';
import { t } from '../i18n';
import { ConversationActivityBubble } from './ConversationActivityBubble';
import { ConversationHistoryStatus } from './ConversationHistoryStatus';
import { useOptionalConversationSessions } from './ConversationSessionsContext';
import type { DisplayMessage } from './conversationDisplayMessage';
import { getRagConversationCopy } from './copy';
import type { EarlierRequest } from './earlierContinuation';

const unsubscribed = () => () => {};

/** An interrupted request at its saved row, in the current or an earlier
 * conversation. Its progress and its answer appear at the same place, or right
 * below its question when nothing else was shown of it. */
export function EarlierInterruptedRequest({
  message,
  request,
  busy,
  render,
}: {
  readonly message: DisplayMessage;
  readonly request: EarlierRequest;
  /** Another request of the shown conversation is running. */
  readonly busy?: boolean;
  readonly render: (message: DisplayMessage) => ReactNode;
}) {
  const store = useOptionalConversationSessions();
  const session = useSyncExternalStore(store?.subscribe ?? unsubscribed, () =>
    store?.earlierRequestSession?.(request),
  );
  const [ready, setReady] = useState(false);
  const readyRef = useRef(ready);
  readyRef.current = ready;
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState('');
  const bubble = session?.messages.find(
    item =>
      item.role === 'assistant' && item.toolMessageId === request.requestId,
  );
  // Another request of the same conversation is never shown as this one.
  const running = Boolean(
    session?.busy && bubble && session.requestActivity?.requestId === bubble.id,
  );
  // The shown conversation has its own stop button and its own error line.
  const shown = session && store?.getSnapshot().activeId === session.id;
  const settled = !running && !starting;
  // Checked again after a run, because a finished request cannot run twice.
  useEffect(() => {
    if (!settled) return undefined;
    const owner = new AbortController();
    const check = async () => {
      const value = await store
        ?.earlierRequestReady?.(request, owner.signal)
        .catch(() => false);
      // The button never goes away for a deleted record without a word.
      const ended = value
        ? undefined
        : await store?.earlierRequestFailure?.(request);
      if (owner.signal.aborted) return;
      setReady(Boolean(value));
      if (ended?.recordDeleted) setError(ended.text);
    };
    // Nothing can be proved behind a locked screen; leaving hides no button.
    if (AppState.currentState !== 'background') check();
    const returned = subscribeToAppStateChanges(state => {
      if (state === 'active' && !readyRef.current) check();
    });
    return () => {
      returned.remove();
      owner.abort();
    };
  }, [store, request, settled]);
  const pending = running ? session?.pendingMessage : undefined;
  const answered = bubble && !bubble.incomplete;
  const start = () => {
    if (!store || starting) return;
    setStarting(true);
    setError('');
    store
      .continueEarlierRequest(request)
      .catch(() => false)
      .then(async started => {
        if (!started)
          setError((await store.earlierRequestFailure(request)).text);
        setStarting(false);
      });
  };
  const alone = message.role === 'user';
  const streaming = pending?.content.trim()
    ? render({
        initialResponse: request.initialResponse,
        ...pending,
        role: 'assistant',
        streaming: true,
        layoutSkeleton: undefined,
      })
    : undefined;
  const reply = streaming ?? (answered ? render(bubble) : undefined);
  const offered = settled && ready && !answered;
  // The shown conversation may already say the same.
  const own = answered || (shown && session.error === error) ? '' : error;
  const failure = settled ? (shown ? '' : session?.error) || own : '';
  const below = (
    <>
      {reply ?? (alone ? null : render(message))}
      {!settled && !streaming ? <ConversationActivityBubble /> : null}
      {session && running && !shown ? (
        <AppButton
          title={getRagConversationCopy().cancel}
          testID="conversation-earlier-stop"
          variant="text"
          size="compact"
          onPress={() => store?.cancel(session.id)}
        />
      ) : null}
      {offered ? (
        <AppButton
          title={t('conversationInterruption.resumeAction')}
          testID="conversation-earlier-continue"
          disabled={busy || session?.busy}
          onPress={start}
        />
      ) : null}
      <ConversationHistoryStatus
        error={failure}
        unsavedCount={shown ? 0 : (session?.unsavedCount ?? 0)}
        retryingSave={!shown && Boolean(session?.retryingSave)}
        onRetrySave={session && (() => store?.retrySave(session.id))}
        restoreFailed={false}
      />
    </>
  );
  if (!alone) return below;
  return (
    <>
      {render(message)}
      {reply || !settled || offered || failure ? (
        <View style={styles.belowQuestion}>{below}</View>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  belowQuestion: { gap: appSpacing.md, marginTop: appSpacing.md },
});
