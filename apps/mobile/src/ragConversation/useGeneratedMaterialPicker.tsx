import { ownsAttachment } from './conversationAttachmentRoute';
import { sendSelectedMaterial } from './sendSelectedMaterial';
import type { ConversationScreenProps } from './ConversationScreenProps';
import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { FlatList } from 'react-native';
import { GeneratedMaterialPickerSurface } from './GeneratedMaterialPickerSurface';
import { savedLabel } from './savedAttachmentLabel';
import { t } from '../i18n';
import { AppButton } from '../layout/AppButton';
import { AppText } from '../layout/AppText';
import { loadRecentSourceStorage } from '../routes/recentSourceStorage';
import {
  subscribeLocalDataClear,
  subscribeLocalSourceDeletion,
} from '../storage/localDataClearEvents';
import { generatedMaterialSelection } from './generatedMaterialSelection';
import { currentRecordingProtection } from './conversationRecordingPickerPage';
import { useRootConversationVisibilitySubscription } from './ConversationSessionsContext';
import type { ConversationSessions } from './conversationSessionTypes';

type Catalog = NonNullable<
  Awaited<ReturnType<typeof generatedMaterialSelection>>
>;
type Row = Catalog['rows'][number];
type Selection = NonNullable<Awaited<ReturnType<Catalog['pick']>>>;
type Ticket = {
  sending?: AbortController;
  catalog?: Catalog;
  selection?: Selection;
  picking?: symbol;
};
function label(row: Row) {
  switch (row.kind) {
    case 'daily':
      return t('ragConversation.material.daily');
    case 'health_summary':
      return t('ragConversation.material.summary');
    case 'visit_questions':
      return t('ragConversation.material.questions');
    case 'health_pattern':
      return t('healthPatterns.title');
    default:
      return t('ragConversation.material.possibilities');
  }
}

/** One draft owns the picker, including any in-flight read after dismissal. */
export function useGeneratedMaterialPicker(
  store: ConversationSessions,
  id: number,
  enabled: boolean,
  isEntryCurrent?: () => boolean,
) {
  const [page, setPage] = useState<Catalog | 'loading' | 'failed'>();
  const [selected, setSelected] = useState<{ preview: Row; summary: string }>();
  const active = useRef<Ticket | null>(null);
  const entry = useRef(isEntryCurrent);
  entry.current = isEntryCurrent;
  const root = useRootConversationVisibilitySubscription();
  const clear = useCallback(() => {
    active.current?.sending?.abort();
    active.current?.catalog?.remove();
    active.current = null;
    setSelected(undefined);
    setPage(undefined);
  }, []);
  const current = useCallback(
    (purpose?: 'display') => {
      const snapshot = store.getSnapshot();
      const session = snapshot.sessions.find(s => s.id === id);
      return (
        enabled &&
        snapshot.activeId === id &&
        !!session &&
        !session.restoreFailed &&
        !session.quarantined &&
        !session.leaseRefreshRequired &&
        (!!active.current?.sending ||
          (!session.busy && !session.preparingSend)) &&
        !session.modelSelectionPending &&
        !session.modelSelectionFailed &&
        !session.dailyReport &&
        !session.entryIntent &&
        !store.directPhotoDrafts.read(id) &&
        store.photoDrafts.get(id).status === 'empty' &&
        ownsAttachment(store.directPhotoDrafts, entry.current, purpose)
      );
    },
    [enabled, store, id],
  );
  useLayoutEffect(() => {
    if (!enabled) return;
    const observe = () => {
      if (active.current && !current('display')) clear();
    };
    const stops = [
      store.subscribe(observe),
      store.directPhotoDrafts.interrupt(clear, () => {
        const ticket = active.current;
        if (!ticket?.catalog || ticket.sending) clear();
        else if (ticket.picking) {
          ticket.catalog.remove();
          ticket.picking = undefined;
          setPage(ticket.catalog);
        }
      }),
      store.directPhotoDrafts.subscribe(observe),
      store.photoDrafts.subscribe(observe),
      subscribeLocalDataClear(clear),
      subscribeLocalSourceDeletion(clear),
      root?.(visible => {
        if (!visible) clear();
      }),
    ];
    return () => {
      stops.forEach(stop => stop?.());
      clear();
    };
  }, [store, current, enabled, clear, root]);
  const open = async () => {
    if (!current() || active.current) return;
    const ticket: Ticket = {};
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
        active.current === ticket &&
        current() &&
        storage.isCurrentLocalAgentMemoryDatabase(db);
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
      ticket.selection ||
      ticket.picking ||
      !current()
    )
      return;
    setPage('loading');
    const choosing = Symbol();
    ticket.picking = choosing;
    const chosen = await ticket.catalog.pick(row).catch(() => undefined);
    if (
      active.current !== ticket ||
      ticket.selection ||
      ticket.picking !== choosing
    )
      return;
    ticket.picking = undefined;
    if (!chosen || !current()) {
      setPage('failed');
      return;
    }
    ticket.selection = chosen;
    setSelected({ preview: chosen.preview, summary });
    setPage(undefined);
  }
  return {
    open,
    clear,
    selected,
    busy: !!page,
    intercept(onSend: ConversationScreenProps['onSend']) {
      const ticket = active.current;
      if (!ticket) return false;
      const choice = ticket.selection;
      if (!choice || !selected || ticket.sending || !current()) return true;
      sendSelectedMaterial(
        store,
        id,
        onSend,
        ticket,
        choice,
        label(choice.preview) + ' ' + selected.summary,
        () => active.current === ticket,
        current,
        clear,
      );
      return true;
    },
    surface: page ? (
      <GeneratedMaterialPickerSurface close={clear}>
        {typeof page === 'string' || !page.rows.length ? (
          <AppText accessibilityRole="alert">
            {t(
              page === 'loading'
                ? 'ragConversation.loading'
                : page === 'failed'
                  ? 'ragConversation.material.unavailable'
                  : 'ragConversation.material.empty',
            )}
          </AppText>
        ) : (
          <FlatList
            accessibilityLabel={t('ragConversation.material.select')}
            data={page.rows}
            keyExtractor={(_, i) => String(i)}
            renderItem={({ item, index }) => {
              const summary = savedLabel(item.savedAt, index);
              return (
                <AppButton
                  variant="list"
                  title={label(item)}
                  summary={summary}
                  onPress={() => {
                    pick(item, summary).catch(clear);
                  }}
                />
              );
            }}
          />
        )}
      </GeneratedMaterialPickerSurface>
    ) : selected ? (
      <>
        <AppButton
          title={t('ragConversation.material.remove')}
          summary={label(selected.preview) + ' ' + selected.summary}
          variant="list"
          onPress={clear}
        />
        <AppText accessibilityRole="alert">
          {t(
            active.current?.selection?.read
              ? 'ragConversation.material.review'
              : 'ragConversation.material.blocked',
          )}
        </AppText>
      </>
    ) : null,
  };
}
