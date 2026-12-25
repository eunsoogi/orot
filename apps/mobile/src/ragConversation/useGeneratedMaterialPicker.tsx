import type { ConversationScreenProps } from './ConversationScreenProps';
import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { Alert } from 'react-native';
import type {
  ComposerDocument,
  GeneratedMaterialCatalog as Catalog,
} from './composerDocuments';
import { confirmSelectedSource } from './confirmSelectedSource';
import { GeneratedMaterialPickerBody } from './GeneratedMaterialPickerBody';
import { generatedMaterialTitle } from './savedAttachmentLabel';
import { t } from '../i18n';
import { loadRecentSourceStorage } from '../routes/recentSourceStorage';
import { generatedMaterialSelection } from './generatedMaterialSelection';
import { currentRecordingProtection } from './conversationRecordingPickerPage';
import {
  useComposerDocument,
  type ComposerDocumentScope,
} from './useComposerDocument';
import { useReferencePickerLifecycle } from './useReferencePickerLifecycle';

type Row = Catalog['rows'][number];
type Ticket = {
  catalog?: Catalog;
  picking?: symbol;
  /** Who may read the chosen result: this open picker, later the composer. */
  owns: () => boolean;
};

/** One composer owns the open picker, including any in-flight read after its
 * dismissal; the attached result belongs to the app. */
export function useGeneratedMaterialPicker(scope: ComposerDocumentScope) {
  const { store, enabled, modelRevision } = scope;
  const held = useComposerDocument('material', scope);
  const { current, documents, stop } = held;
  const [page, setPage] = useState<Catalog | 'loading' | 'failed'>();
  const active = useRef<Ticket | null>(null);
  const close = useCallback(() => {
    active.current?.catalog?.remove();
    active.current = null;
    setPage(undefined);
  }, []);
  // An open list belongs to the model it was opened for.
  useLayoutEffect(() => close, [modelRevision, close]);
  const suspend = useCallback(() => {
    stop();
    const ticket = active.current;
    if (!ticket?.catalog) close();
    else if (ticket.picking) {
      ticket.catalog.remove();
      ticket.picking = undefined;
      setPage(ticket.catalog);
    }
  }, [close, stop]);
  const deleted = useCallback(() => {
    close();
    // Keep only the removable card; the next Send says why it cannot go.
    const document = documents.find('material');
    if (document) documents.retire(document);
  }, [close, documents]);
  useReferencePickerLifecycle({
    store,
    enabled,
    picker: active,
    current,
    close,
    stop,
    suspend,
    deleted,
  });
  const open = async () => {
    if (!current() || active.current || held.document) return;
    const ticket: Ticket = {
      owns: () => active.current === ticket && current(),
    };
    active.current = ticket;
    setPage('loading');
    try {
      if (
        !(await currentRecordingProtection()) ||
        active.current !== ticket ||
        !current()
      )
        return;
      const storage = await loadRecentSourceStorage();
      const db = await storage.openLocalAgentMemoryDatabase();
      const owns = () =>
        ticket.owns() && storage.isCurrentLocalAgentMemoryDatabase(db);
      const catalog = await generatedMaterialSelection(db, owns);
      if (catalog && owns()) ticket.catalog = catalog;
    } catch {
      // A retired or unavailable protected store supplies no selectable rows.
    } finally {
      if (active.current === ticket) setPage(ticket.catalog ?? 'failed');
    }
  };
  async function pick(row: Row, summary: string) {
    const ticket = active.current;
    if (
      !ticket?.catalog ||
      ticket.catalog !== page ||
      ticket.picking ||
      !current()
    )
      return;
    setPage('loading');
    const choosing = Symbol();
    ticket.picking = choosing;
    const chosen = await ticket.catalog.pick(row).catch(() => undefined);
    if (active.current !== ticket || ticket.picking !== choosing) return;
    ticket.picking = undefined;
    if (!chosen || !current()) {
      setPage('failed');
      return;
    }
    const document: ComposerDocument<'material'> = {
      kind: 'material',
      choice: chosen,
      summary,
      release: ticket.catalog.remove,
    };
    ticket.owns = () =>
      documents.holds(document) && !store.directPhotoDrafts.paused();
    active.current = null;
    setPage(undefined);
    documents.add(document);
  }
  /** A result that changed since it was chosen is never sent. A lock during the
   * check refuses this Send only. */
  const recheck = async (document: ComposerDocument<'material'>) => {
    const same = await document.choice.recheck().catch(() => false);
    if (
      !same &&
      !store.directPhotoDrafts.paused() &&
      (await currentRecordingProtection())
    )
      documents.retire(document);
    return same;
  };
  const dispatch = (
    document: ComposerDocument<'material'>,
    onSend: ConversationScreenProps['onSend'],
  ) => {
    const { choice, summary } = document;
    const { holdRevision, read, identity } = choice;
    return held.send(document, onSend, {
      ready: () => recheck(document),
      observe: (signal, isCurrent) => ({
        selectedMaterial: {
          signal,
          isCurrent,
          holdRevision,
          read,
          identity,
          confirm: confirmSelectedSource.bind(
            null,
            generatedMaterialTitle(choice.preview.kind) + ' ' + summary,
          ),
        },
      }),
    });
  };
  const { document } = held;
  return {
    open,
    close,
    selected: document,
    busy: !!page,
    /** True means this tap belongs to the attachment, even when it is refused. */
    intercept(onSend: ConversationScreenProps['onSend']) {
      if (!document) return !!page;
      if (documents.running(document)) return true;
      const { choice, retired } = document;
      // Report a blocked selection only on Send; the draft stays thumbnail-only.
      if (retired || !choice.read) {
        Alert.alert(t('ragConversation.material.blocked'));
        if (!retired) recheck(document).catch(() => {});
      } else if (!current()) held.refuse();
      else dispatch(document, onSend).catch(() => {});
      return true;
    },
    surface: page ? (
      <GeneratedMaterialPickerBody
        page={page}
        close={close}
        select={(item, summary) => {
          pick(item, summary).catch(close);
        }}
      />
    ) : null,
    card: document
      ? {
          kind: 'material' as const,
          title: generatedMaterialTitle(document.choice.preview.kind),
          removeLabel:
            t('ragConversation.material.remove') +
            ', ' +
            generatedMaterialTitle(document.choice.preview.kind) +
            ' ' +
            document.summary,
          onRemove: () => documents.remove(document),
        }
      : undefined,
  };
}
