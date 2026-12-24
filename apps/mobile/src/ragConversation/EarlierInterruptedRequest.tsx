import {
  useEffect,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { AppButton } from '../layout/AppButton';
import { t } from '../i18n';
import { ConversationActivityBubble } from './ConversationActivityBubble';
import { ConversationHistoryStatus } from './ConversationHistoryStatus';
import { useOptionalConversationSessions } from './ConversationSessionsContext';
import type { DisplayMessage } from './conversationDisplayMessage';
import { getRagConversationCopy } from './copy';
import type { EarlierRequest } from './earlierContinuation';

const unsubscribed = () => () => {};

/** An interrupted request in its earlier conversation. Its answer appears at
 * the same place, and the shown conversation is not changed. */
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
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState('');
  const settled = !session?.busy && !starting;
  // Checked again after a run, because a finished request cannot run twice.
  useEffect(() => {
    if (!settled) return undefined;
    const owner = new AbortController();
    const show = (value: boolean) => {
      if (!owner.signal.aborted) setReady(value);
    };
    store?.earlierRequestReady?.(request, owner.signal).then(show, () => {
      show(false);
    });
    return () => owner.abort();
  }, [store, request, settled]);
  const pending = session?.busy ? session.pendingMessage : undefined;
  const bubble = session?.messages.find(
    item =>
      item.role === 'assistant' && item.toolMessageId === request.requestId,
  );
  const answered = bubble && !bubble.incomplete;
  const start = () => {
    if (!store || starting) return;
    setStarting(true);
    setError('');
    store
      .continueEarlierRequest(request)
      .catch(() => false)
      .then(started => {
        setStarting(false);
        if (!started) setError(store.earlierRequestFailure);
      });
  };
  return (
    <>
      {pending?.content.trim()
        ? render({
            ...pending,
            role: 'assistant',
            streaming: true,
            layoutSkeleton: undefined,
          })
        : render(answered ? bubble : message)}
      {!settled && !pending?.content.trim() ? (
        <ConversationActivityBubble />
      ) : null}
      {session?.busy ? (
        <AppButton
          title={getRagConversationCopy().cancel}
          testID="conversation-earlier-stop"
          variant="text"
          size="compact"
          onPress={() => store?.cancel(session.id)}
        />
      ) : null}
      {settled && ready && !answered ? (
        <AppButton
          title={t('conversationInterruption.resumeAction')}
          testID="conversation-earlier-continue"
          disabled={busy}
          onPress={start}
        />
      ) : null}
      <ConversationHistoryStatus
        error={settled ? session?.error || error : ''}
        unsavedCount={session?.unsavedCount ?? 0}
        retryingSave={Boolean(session?.retryingSave)}
        onRetrySave={session && (() => store?.retrySave(session.id))}
        restoreFailed={false}
      />
    </>
  );
}
