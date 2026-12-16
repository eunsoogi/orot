import { ownGeneratedMaterialPickerScope } from './generatedMaterialPickerScope';
import { sendSelectedMaterial } from './sendSelectedMaterial';
import type { ConversationScreenProps } from './ConversationScreenProps';
import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { FlatList } from 'react-native';
import { GeneratedMaterialPickerSurface } from './GeneratedMaterialPickerSurface';
import { generatedMaterialTitle, savedLabel } from './savedAttachmentLabel';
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
  modelRevision?: number;
  retired?: true;
  sending?: AbortController;
  catalog?: Catalog;
  selection?: Selection;
  picking?: symbol;
};
/** One draft owns the picker, including any in-flight read after dismissal. */
export function useGeneratedMaterialPicker(
  store: ConversationSessions,
  id: number,
  enabled: boolean,
  isEntryCurrent?: () => boolean,
  modelRevision?: number,
) {
  const [page, setPage] = useState<Catalog | 'loading' | 'failed'>();
  const [selected, setSelected] = useState<{ preview: Row; summary: string }>();
  const active = useRef<Ticket | null>(null);
  const entry = useRef(isEntryCurrent);
  entry.current = isEntryCurrent;
  const revision = useRef(modelRevision);
  revision.current = modelRevision;
  const root = useRootConversationVisibilitySubscription();
  const clear = useCallback(() => {
    active.current?.sending?.abort();
    active.current?.catalog?.remove();
    active.current = null;
    setSelected(undefined);
    setPage(undefined);
  }, []);
  const current = useCallback(
    (purpose?: 'display', ignoreModel = false) =>
      ownGeneratedMaterialPickerScope({
        store,
        id,
        enabled,
        entry: entry.current,
        modelRevision: revision.current,
        ticket: active.current,
        purpose,
        ignoreModel,
      }),
    [enabled, store, id],
  );
  const observe = useCallback(
    (committedDeletion = false) => {
      const ticket = active.current;
      if (!ticket) return;
      if (!current('display', true)) return clear();
      if (ticket.retired || (!committedDeletion && current('display'))) return;
      if (!ticket.selection) {
        clear();
        return;
      }
      // Preserve only the removable label. Clearing the whole ticket here would
      // make the same Send fall through to the ordinary composer route.
      active.current = { retired: true };
      ticket.sending?.abort();
      ticket.catalog?.remove();
      setPage(undefined);
    },
    [current, clear],
  );
  useLayoutEffect(() => observe(), [modelRevision, observe]);
  useLayoutEffect(() => {
    if (!enabled) return;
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
      subscribeLocalSourceDeletion(() => observe(true)),
      root?.(visible => {
        if (!visible) clear();
      }),
    ];
    return () => {
      stops.forEach(stop => stop?.());
      clear();
    };
  }, [store, observe, enabled, clear, root]);
  const open = async () => {
    if (!current() || active.current) return;
    const ticket: Ticket = { modelRevision: revision.current };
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
        generatedMaterialTitle(choice.preview.kind) + ' ' + selected.summary,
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
                  title={generatedMaterialTitle(item.kind)}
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
          summary={
            generatedMaterialTitle(selected.preview.kind) +
            ' ' +
            selected.summary
          }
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
