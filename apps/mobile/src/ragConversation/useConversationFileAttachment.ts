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
  const draftKeyRef = useRef(
    `conversation-file:${id}:${routeKey ?? 'root'}:${modelRevision ?? 0}`,
  );
  const [selected, setSelected] = useState<ConversationFileReceipt | null>(
    null,
  );
  const [picking, setPicking] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const mounted = useRef(false);
  const tokenRef = useRef(0);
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
      !session.busy &&
      !session.preparingSend &&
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
    setPicking(false);
    setSelected(null);
    setError(undefined);
    invalidateConversationFileDraft(draftKeyRef.current).catch(() => {});
  }, []);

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
    if (!isCurrent() || picking || selected) return;
    const token = tokenRef.current + 1;
    tokenRef.current = token;
    setPicking(true);
    setError(undefined);
    try {
      const receipt = await pickConversationFile(
        draftKeyRef.current,
        CONVERSATION_API_DOCUMENT_MAX_BYTES,
      );
      if (tokenRef.current !== token || !isCurrent()) {
        if (receipt) {
          invalidateConversationFileDraft(draftKeyRef.current).catch(() => {});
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
  }, [isCurrent, picking, selected]);

  const remove = useCallback(() => {
    const current = selected;
    tokenRef.current += 1;
    setPicking(false);
    setSelected(null);
    setError(undefined);
    if (current) {
      removeConversationFile(draftKeyRef.current, current.id).catch(() => {});
    }
  }, [selected]);

  const selectedLabel = selected
    ? `${
        selected.mediaType === 'application/pdf'
          ? t('ragConversation.file.pdfLabel')
          : t('ragConversation.file.textLabel')
      } · ${formatByteSize(selected.byteCount)}`
    : '';

  return {
    available: hasConversationFilePicker(),
    draftKey: draftKeyRef.current,
    selected,
    selectedLabel,
    picking,
    error,
    blocksSend: shouldBlockTextOnlySendForFileDraft({
      pending: picking,
      staged: Boolean(selected),
    }),
    pick: () => {
      pick().catch(() => {});
    },
    remove,
    clear,
    reportUnsupportedModel: () => {
      setError(t('ragConversation.file.unsupportedModel'));
    },
  };
}
