import { confirmSelectedSource } from './confirmSelectedSource';
import { pinRecordingChoice } from './savedAttachmentLabel';
import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { Keyboard } from 'react-native';
import type { RecentMediaRow } from '../routes/recentSourceReader';
import {
  currentRecordingProtection,
  emptyRecordingPage,
  requestRecordingPickerPage,
  pauseRecordingPicker,
  type RecordingPickerRequest,
} from './conversationRecordingPickerPage';
import { conversationEntryForSession } from './useConversationEntryIntent';
import type { ConversationScreenProps } from './ConversationScreenProps';
import {
  useComposerDocument,
  type ComposerDocumentScope,
} from './useComposerDocument';
import { useReferencePickerLifecycle } from './useReferencePickerLifecycle';
import type { ComposerDocument } from './composerDocuments';
import { t } from '../i18n';

/** Browsing reads bounded committed metadata only. Consent for transcript use never comes from the picker. */
export function useConversationRecordingAttachment(
  scope: ComposerDocumentScope,
) {
  const { store, id, modelRevision, enabled } = scope;
  const held = useComposerDocument('recording', scope);
  const { documents, stop } = held;
  const [page, setPage] = useState(emptyRecordingPage);
  const [open, setOpen] = useState(false);
  const picker = useRef<RecordingPickerRequest | null>(null);
  const pickRevision = useRef(0);
  const owns = held.current;
  const current = useCallback(
    (options?: Parameters<typeof owns>[0]) => {
      const entry = conversationEntryForSession(store, id);
      return owns(options) && (!entry || entry.intent === 'conversation');
    },
    [store, id, owns],
  );

  const close = useCallback(() => {
    picker.current?.controller.abort();
    picker.current = null;
    setOpen(false);
    setPage(emptyRecordingPage);
  }, []);
  const suspend = useCallback(() => {
    stop();
    pauseRecordingPicker(picker, setPage);
  }, [stop]);
  const deleted = useCallback(
    (ids?: ReadonlySet<string>) => {
      close();
      const document = documents.find('recording');
      if (document && (!ids || ids.has(document.row.key)))
        documents.remove(document);
    },
    [close, documents],
  );
  // An open list belongs to the model it was opened for.
  useLayoutEffect(() => close, [modelRevision, close]);
  useReferencePickerLifecycle({
    store,
    enabled,
    picker,
    current,
    close,
    stop,
    suspend,
    deleted,
  });

  const request = async () => {
    const owner = picker.current;
    if (owner)
      await requestRecordingPickerPage(
        owner,
        () => picker.current === owner && current(),
        setPage,
      );
  };

  const dispatch = (
    choice: ComposerDocument<'recording'>,
    onSend: ConversationScreenProps['onSend'],
  ) => {
    const { row, pin } = choice;
    return held.send(choice, onSend, {
      async ready() {
        const witness = await pin.hold();
        const allowed =
          witness?.current() &&
          (await currentRecordingProtection()) &&
          witness.current();
        witness?.dispose();
        return allowed === true;
      },
      observe: (signal, isCurrent) => ({
        selectedRecordingTranscript: {
          sourceId: row.key,
          confirm: confirmSelectedSource.bind(null, pin.name),
          holdRevision: pin.hold,
          signal,
          isCurrent,
        },
      }),
    });
  };

  const { document } = held;
  // The row of the running question stands for a choice that was handed over.
  const shown =
    document && !(document.admitted && documents.running(document))
      ? document
      : undefined;
  return {
    enabled: enabled && modelRevision !== undefined,
    selected: shown?.row ?? null,
    selectedName: shown?.pin.name,
    open,
    page,
    openPicker() {
      const session = store.getSnapshot().sessions.find(item => item.id === id);
      if (
        !current() ||
        documents.find('recording') ||
        session?.busy ||
        session?.preparingSend ||
        picker.current
      )
        return;
      Keyboard.dismiss();
      picker.current = {
        controller: new AbortController(),
        pending: false,
        rows: [],
      };
      setOpen(true);
      request().catch(() => {});
    },
    close,
    more: () => request().catch(() => {}),
    remove() {
      close();
      if (document) documents.remove(document);
    },
    async pick(row: RecentMediaRow) {
      const owner = picker.current;
      if (!owner || owner.pending || !owner.rows.includes(row) || !current())
        return;
      const revision = ++pickRevision.current;
      const allowed = await currentRecordingProtection();
      if (
        pickRevision.current !== revision ||
        picker.current !== owner ||
        !current()
      )
        return;
      if (allowed !== true) {
        close();
        return;
      }
      const next = await pinRecordingChoice(row, owner.rows);
      if (
        pickRevision.current !== revision ||
        picker.current !== owner ||
        !current() ||
        !owner.rows.includes(row)
      ) {
        next?.retire();
        return;
      }
      if (!next?.current()) {
        next?.retire();
        setPage(previous => ({ ...previous, unsupported: true }));
        return;
      }
      close();
      documents.add({
        kind: 'recording',
        row,
        pin: next,
        release: next.retire,
      });
    },
    /** True means this tap belongs to the attachment, even when it is refused. */
    intercept(onSend: ConversationScreenProps['onSend']) {
      if (!document) return open;
      if (documents.running(document)) return true;
      if (!current()) held.refuse();
      else if (!document.pin.current())
        held.refuse(t('ragConversation.recording.unsupported'));
      else dispatch(document, onSend).catch(() => {});
      return true;
    },
  };
}
