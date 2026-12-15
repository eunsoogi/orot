import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { t } from '../i18n';
import { CONVERSATION_API_DOCUMENT_MAX_BYTES } from '../providers/apiKey/apiKeyDocumentMedia';
import { subscribeLocalDataClear } from '../storage/localDataClearEvents';
import { conversationExecutionNative } from './conversationExecutionNative';
import {
  conversationFileErrorCode,
  hasConversationFilePicker,
  invalidateConversationFileDraft,
  pickConversationFile,
  removeConversationFile,
  type ConversationFilePickerErrorCode,
  type ConversationFileReceipt,
} from './conversationFileNativeModule';
import { shouldBlockTextOnlySendForFileDraft } from './conversationFileTransferPolicy';
import { dispatchConversationFileSend } from './dispatchConversationFileSend';
import { useRootConversationVisibilitySubscription } from './ConversationSessionsContext';
import type { ConversationSessions } from './conversationSessionTypes';

function formatByteSize(byteCount: number): string {
  if (byteCount < 1024) return `${byteCount} B`;
  const kilobytes = byteCount / 1024;
  if (kilobytes < 1024) return `${Math.max(1, Math.round(kilobytes))} KB`;
  return `${(kilobytes / 1024).toFixed(1)} MB`;
}

function errorMessageFor(code: ConversationFilePickerErrorCode): string {
  switch (code) {
    case 'UNSUPPORTED_TYPE':
      return t('ragConversation.file.unsupportedFormat');
    case 'INVALID_SIZE':
      return t('ragConversation.file.invalidSize');
    case 'INVALID_CONTENT':
      return t('ragConversation.file.invalidContent');
    default:
      return t('ragConversation.file.unavailable');
  }
}

/**
 * Owns one native file staging draft bound to a single Conversation session and mount.
 * Preserves composer draft text across selection, cancellation, rejection, and removal.
 */
export function useConversationFileAttachment(input: {
  readonly store: ConversationSessions;
  readonly id: number;
  readonly enabled: boolean;
  readonly routeKey?: string;
  readonly modelRevision?: number;
  readonly isEntryCurrent?: () => boolean;
}) {
  const { store, id, enabled, routeKey, modelRevision, isEntryCurrent } = input;
  const subscribeRoot = useRootConversationVisibilitySubscription();
  const draftKey = `conversation-file:${id}:${routeKey ?? 'root'}:${modelRevision ?? 0}`;
  const [selected, setSelected] = useState<ConversationFileReceipt | null>(
    null,
  );
  const [picking, setPicking] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const mounted = useRef(false);
  const tokenRef = useRef(0);
  const sendControllerRef = useRef<AbortController | null>(null);
  const entryRef = useRef(isEntryCurrent);
  entryRef.current = isEntryCurrent;

  const isCurrent = useCallback(() => {
    const snapshot = store.getSnapshot();
    const session = snapshot.sessions.find(item => item.id === id);
    return Boolean(
      mounted.current &&
      enabled &&
      snapshot.activeId === id &&
      session &&
      (Boolean(sendControllerRef.current) ||
        (!session.busy && !session.preparingSend)) &&
      !session.restoreFailed &&
      !session.quarantined &&
      !store.directPhotoDrafts.paused() &&
      !store.directPhotoDrafts.read(id) &&
      store.photoDrafts.get(id).status === 'empty' &&
      (entryRef.current?.() ?? true),
    );
  }, [store, id, enabled]);

  const clear = useCallback(() => {
    tokenRef.current += 1;
    sendControllerRef.current?.abort();
    sendControllerRef.current = null;
    setPicking(false);
    setSending(false);
    setSelected(null);
    setError(undefined);
    invalidateConversationFileDraft(draftKey).catch(() => {});
  }, [draftKey]);

  useLayoutEffect(() => {
    mounted.current = true;
    const observe = () => {
      if (!isCurrent()) clear();
    };
    const stops = [
      store.subscribe(observe),
      store.photoDrafts.subscribe(observe),
      store.directPhotoDrafts.interrupt(clear),
      subscribeLocalDataClear(clear),
      subscribeRoot?.(visible => {
        if (!visible) clear();
      }),
      conversationExecutionNative()?.subscribe(event => {
        if (event.kind === 'protectedData' && !event.available) clear();
      }),
    ];
    return () => {
      mounted.current = false;
      stops.forEach(stop => stop?.());
      clear();
    };
  }, [store, isCurrent, clear, subscribeRoot]);

  const pick = useCallback(async () => {
    if (!isCurrent() || picking || sending || selected) return;
    const token = tokenRef.current + 1;
    tokenRef.current = token;
    setPicking(true);
    setError(undefined);
    try {
      const receipt = await pickConversationFile(
        draftKey,
        CONVERSATION_API_DOCUMENT_MAX_BYTES,
      );
      if (tokenRef.current !== token || !isCurrent()) {
        if (receipt) {
          // A remounted draft may already own another receipt under this key.
          removeConversationFile(draftKey, receipt.id).catch(() => {});
        }
        return;
      }
      setSelected(receipt);
    } catch (failure) {
      if (tokenRef.current !== token || !isCurrent()) return;
      setError(errorMessageFor(conversationFileErrorCode(failure)));
    } finally {
      if (tokenRef.current === token && mounted.current) setPicking(false);
    }
  }, [draftKey, isCurrent, picking, sending, selected]);

  const remove = useCallback(() => {
    const current = selected;
    tokenRef.current += 1;
    sendControllerRef.current?.abort();
    sendControllerRef.current = null;
    setPicking(false);
    setSending(false);
    setSelected(null);
    setError(undefined);
    if (current) {
      removeConversationFile(draftKey, current.id).catch(() => {});
    }
  }, [draftKey, selected]);

  const selectedLabel = selected
    ? `${
        selected.mediaType === 'application/pdf'
          ? t('ragConversation.file.pdfLabel')
          : t('ragConversation.file.textLabel')
      } ${formatByteSize(selected.byteCount)}`
    : '';

  const dispatch = useCallback(async () => {
    if (!selected || picking || sending || sendControllerRef.current) return;
    if (!isCurrent()) return;
    const controller = new AbortController();
    sendControllerRef.current = controller;
    setSending(true);
    setError(undefined);
    const owns = () =>
      sendControllerRef.current === controller &&
      !controller.signal.aborted &&
      isCurrent();
    try {
      const result = await dispatchConversationFileSend({
        store,
        id,
        draftKey,
        receipt: selected,
        selectedLabel,
        signal: controller.signal,
        isCurrent: owns,
        onConsumed: () => {
          if (mounted.current) setSelected(null);
        },
      });
      if (!owns()) return;
      if (result.status === 'unsupported_model') {
        setError(t('ragConversation.file.unsupportedModel'));
      } else if (result.status === 'missing_settings_consent') {
        setError(t('ragConversation.file.settingsConsentRequired'));
      } else if (result.status === 'unsupported_format') {
        setError(t('ragConversation.file.unsupportedFormat'));
      } else if (result.status === 'size_exceeded') {
        setError(t('ragConversation.file.invalidSize'));
      } else if (result.status === 'route_changed') {
        setError(t('ragConversation.file.routeChanged'));
      } else if (result.status === 'unavailable') {
        setError(t('ragConversation.file.unavailable'));
      }
    } finally {
      if (sendControllerRef.current === controller) {
        sendControllerRef.current = null;
        if (mounted.current) setSending(false);
      }
    }
  }, [
    draftKey,
    id,
    isCurrent,
    picking,
    selected,
    selectedLabel,
    sending,
    store,
  ]);

  return {
    available: hasConversationFilePicker(),
    draftKey,
    selected,
    selectedLabel,
    picking,
    sending,
    error,
    blocksSend: shouldBlockTextOnlySendForFileDraft({
      pending: picking || sending,
      staged: Boolean(selected),
    }),
    pick: () => {
      pick().catch(() => {});
    },
    dispatch: () => {
      dispatch().catch(() => {});
    },
    remove,
    clear,
  };
}
