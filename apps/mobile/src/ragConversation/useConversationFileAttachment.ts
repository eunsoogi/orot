import { formatByteSize } from './conversationFileByteSize';
import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { t } from '../i18n';
import { CONVERSATION_API_DOCUMENT_MAX_BYTES } from '../providers/apiKey/apiKeyDocumentMedia';
import {
  conversationFileErrorCode,
  hasConversationFilePicker,
  invalidateConversationFileDraft,
  pickConversationFile,
  removeConversationFile,
} from './conversationFileNativeModule';
import { tellLostFile } from './lostConversationFile';
import { shouldBlockTextOnlySendForFileDraft } from './conversationFileTransferPolicy';
import { dispatchConversationFileSend } from './dispatchConversationFileSend';
import {
  filePickErrorCopy,
  fileSendErrorCopy,
} from './conversationFileErrorCopy';
import type { ConversationScreenProps } from './ConversationScreenProps';
import {
  useComposerDocument,
  type ComposerDocumentScope,
} from './useComposerDocument';
import { useReferencePickerLifecycle } from './useReferencePickerLifecycle';

/** The open picker lists files outside this app, so no deletion touches it. */
const keepPicker = () => {};

/**
 * Picks and sends one file. The chosen file belongs to the app and stays in the
 * composer until its single-use read; the open picker belongs to this mounted
 * composer. A running Send goes on when the person leaves the screen or the app.
 */
export function useConversationFileAttachment({
  routeKey,
  send,
  ...scope
}: ComposerDocumentScope & {
  readonly send?: ConversationScreenProps['onSend'];
  readonly routeKey?: string;
}) {
  const { store, id, enabled, modelRevision } = scope;
  const draftKey = `conversation-file:${id}:${routeKey ?? 'root'}:${modelRevision ?? 0}`;
  const held = useComposerDocument('file', scope);
  const { current: owns, documents, stop, track } = held;
  const { document } = held;
  const [picking, setPicking] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const mounted = useRef(false);
  const picker = useRef<object | null>(null);
  const running = useRef<AbortController | null>(null);
  /** The person ended this Send, so its end needs no words. */
  const cancelled = useRef(new WeakSet<AbortController>());

  const current = useCallback(
    (options?: Parameters<typeof owns>[0]) =>
      owns({ ...options, ordinary: false }),
    [owns],
  );
  const pause = useCallback(() => {
    picker.current = null;
    setPicking(false);
  }, []);
  /** A receipt that still arrives after this is given back to its owner. */
  const closePicker = useCallback(() => {
    if (!picker.current) return;
    picker.current = null;
    setPicking(false);
    invalidateConversationFileDraft(draftKey).catch(() => {});
  }, [draftKey]);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useReferencePickerLifecycle({
    store,
    enabled,
    picker,
    current,
    close: closePicker,
    stop,
    suspend: pause,
    deleted: keepPicker,
  });

  const pick = async () => {
    if (!current() || picker.current || sending || document) return;
    const token = {};
    picker.current = token;
    setPicking(true);
    setError(undefined);
    try {
      const receipt = await pickConversationFile(
        draftKey,
        CONVERSATION_API_DOCUMENT_MAX_BYTES,
      );
      if (picker.current !== token || !current()) {
        if (receipt) {
          // A remounted draft may already own another receipt under this key.
          removeConversationFile(draftKey, receipt.id).catch(() => {});
        }
        return;
      }
      if (receipt)
        documents.add({
          kind: 'file',
          receipt,
          draftKey,
          release: () => {
            invalidateConversationFileDraft(draftKey).catch(() => {});
          },
        });
    } catch (failure) {
      if (picker.current !== token || !current()) return;
      setError(filePickErrorCopy(conversationFileErrorCode(failure)));
    } finally {
      if (picker.current === token) {
        picker.current = null;
        if (mounted.current) setPicking(false);
      }
    }
  };

  /** The person's own removal, which also ends its running Send. */
  const remove = () => {
    if (running.current) {
      cancelled.current.add(running.current);
      running.current = null;
      setSending(false);
    }
    setError(undefined);
    if (!document) return;
    document.sending?.abort();
    documents.take(document);
    const { draftKey: key, receipt } = document;
    removeConversationFile(key, receipt.id).catch(() => {});
  };

  const selectedLabel = document
    ? `${
        document.receipt.mediaType === 'application/pdf'
          ? t('ragConversation.file.pdfLabel')
          : t('ragConversation.file.textLabel')
      } ${formatByteSize(document.receipt.byteCount)}`
    : '';

  const dispatch = async () => {
    if (!document || picking || documents.running(document)) return;
    if (!current()) return held.refuse();
    const controller = documents.begin(document);
    if (!controller) return;
    const release = track(controller);
    running.current = controller;
    setSending(true);
    setError(undefined);
    const ownsSend = () =>
      !controller.signal.aborted && current({ sending: true });
    let consumed = false;
    const tellLost = tellLostFile(store, id);
    try {
      const result = await dispatchConversationFileSend({
        store,
        id,
        draftKey: document.draftKey,
        receipt: document.receipt,
        selectedLabel,
        signal: controller.signal,
        isCurrent: ownsSend,
        send,
        onConsumed: () => {
          consumed = true;
          documents.take(document);
        },
      });
      // The person's own stop needs no words. Any other end after the single-use
      // read has to say that the file is gone.
      const lost = consumed && !cancelled.current.has(controller);
      const reason = fileSendErrorCopy(result);
      if (
        mounted.current &&
        ownsSend() &&
        !(lost && result.status === 'cancelled')
      )
        setError(reason);
      else if (lost && result.status !== 'answer') tellLost();
      // The person left this composer, so the conversation keeps the reason.
      else if (reason && !mounted.current && ownsSend())
        store.directPhotoDrafts.whenActive(() => store.refuseSend(id, reason));
    } finally {
      documents.settle(document, controller, false);
      release();
      if (running.current === controller) {
        running.current = null;
        if (mounted.current) setSending(false);
      }
    }
  };

  return {
    available: hasConversationFilePicker(),
    selected: document?.receipt ?? null,
    selectedLabel,
    picking,
    sending,
    error,
    blocksSend: shouldBlockTextOnlySendForFileDraft({
      pending: picking || sending,
      staged: Boolean(document),
    }),
    pick: () => {
      pick().catch(() => {});
    },
    dispatch: () => {
      dispatch().catch(() => {});
    },
    remove,
    /** The person's own Stop: it ends the picker and the Send without words. */
    clear() {
      closePicker();
      remove();
      stop();
    },
  };
}
