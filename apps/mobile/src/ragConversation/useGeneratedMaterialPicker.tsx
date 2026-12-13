import { sendSelectedMaterial } from './sendSelectedMaterial';
import type { ConversationScreenProps } from './ConversationScreenProps';
import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { FlatList, StyleSheet } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { formatDateTime, formatNumber, t } from '../i18n';
import { appSpacing } from '../layout/appSpacing';
import { appColors } from '../layout/appColors';
import { AppButton } from '../layout/AppButton';
import { AppText } from '../layout/AppText';
import { NavigationModal } from '../navigation/NavigationModal';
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
};
// Positions belong only to this visible catalog. Never display an artifact ID.
function savedLabel(row: Row, index: number) {
  const saved = new Date(row.savedAt);
  return t('ragConversation.material.saved', {
    time: formatDateTime(saved),
    seconds: formatNumber(saved.getSeconds(), { minimumIntegerDigits: 2 }),
    position: formatNumber(index + 1),
  });
}
function label(row: Row) {
  switch (row.kind) {
    case 'daily':
      return t('ragConversation.material.daily');
    case 'health_summary':
      return t('ragConversation.material.summary');
    case 'visit_questions':
      return t('ragConversation.material.questions');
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
  const current = useCallback(() => {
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
      !store.directPhotoDrafts.paused() &&
      !store.directPhotoDrafts.read(id) &&
      store.photoDrafts.get(id).status === 'empty' &&
      (entry.current?.() ?? true)
    );
  }, [enabled, store, id]);
  useLayoutEffect(() => {
    if (!enabled) return;
    const observe = () => {
      if (active.current && !current()) clear();
    };
    const stops = [
      store.subscribe(observe),
      store.directPhotoDrafts.interrupt(clear),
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
      !current()
    )
      return;
    setPage('loading');
    const chosen = await ticket.catalog.pick(row);
    if (active.current !== ticket || ticket.selection) return;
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
      <NavigationModal presentationStyle="pageSheet" onRequestClose={clear}>
        <SafeAreaView style={styles.page} accessibilityViewIsModal>
          <AppText accessibilityRole="header">
            {t('ragConversation.material.select')}
          </AppText>
          <AppButton
            title={t('ragConversation.recording.close')}
            variant="cancel"
            onPress={clear}
          />
          {typeof page === 'string' || !page.rows.length ? (
            <AppText accessibilityRole="alert">
              {t(
                page === 'loading'
                  ? 'ragConversation.loading'
                  : 'ragConversation.material.unavailable',
              )}
            </AppText>
          ) : (
            <FlatList
              data={page.rows}
              keyExtractor={(_, i) => String(i)}
              renderItem={({ item, index }) => {
                const summary = savedLabel(item, index);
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
        </SafeAreaView>
      </NavigationModal>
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

const styles = StyleSheet.create({
  page: { flex: 1, padding: appSpacing.lg, backgroundColor: appColors.surface },
});
