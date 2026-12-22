import { useCallback, useRef, useState } from 'react';
import { Alert, Keyboard } from 'react-native';
import { fingerprint } from '../aiFeatures/integration/evidenceUtils';
import { t } from '../i18n';
import type { ConversationScreenProps } from './ConversationScreenProps';
import type { ConversationSessions } from './conversationSessionTypes';
import { ownGeneratedMaterialPickerScope } from './generatedMaterialPickerScope';
import {
  createHealthRecordBrowser,
  type HealthRecordBrowser,
  type HealthRecordBrowserState,
} from './healthRecordBrowser';
import { healthRecordChoiceLabel } from './healthRecordChoiceRows';
import { HealthRecordPickerSheet } from './HealthRecordPickerSheet';
import { pinHealthRecords, type PinnedHealthRecords } from './pinHealthRecords';
import { sendSelectedHealthRecords } from './sendSelectedHealthRecords';
import { useReferencePickerLifecycle } from './useReferencePickerLifecycle';

type Ticket = {
  browser?: HealthRecordBrowser;
  attaching?: boolean;
  pin?: PinnedHealthRecords;
  /** Every row and source identity whose deletion must end this choice. */
  sources?: ReadonlySet<string>;
  retired?: true;
  sending?: AbortController;
  /** Consent is asked again for each Send, but never moves to another model. */
  sentRevision?: number;
};

/** One draft owns the open picker, the attached rows and their Send. */
export function useHealthRecordPicker(
  store: ConversationSessions,
  id: number,
  enabled: boolean,
  isEntryCurrent?: () => boolean,
  modelRevision?: number,
) {
  const [view, setView] = useState<{
    readonly browser: HealthRecordBrowser;
    readonly state: HealthRecordBrowserState;
  }>();
  const [attaching, setAttaching] = useState(false);
  const [selected, setSelected] = useState<{ readonly label: string }>();
  const active = useRef<Ticket | null>(null);
  const live = useRef({ isEntryCurrent, modelRevision });
  live.current = { isEntryCurrent, modelRevision };

  const current = useCallback(
    (purpose?: 'display') => {
      const ticket = active.current;
      const revision = live.current.modelRevision;
      return ownGeneratedMaterialPickerScope({
        store,
        id,
        enabled,
        entry: live.current.isEntryCurrent,
        modelRevision: revision,
        ticket: ticket && {
          retired: ticket.retired,
          sending: ticket.sending,
          modelRevision: ticket.sending ? ticket.sentRevision : revision,
        },
        purpose,
        ignoreModel: purpose === 'display',
      });
    },
    [store, id, enabled],
  );
  const clear = useCallback(() => {
    const ticket = active.current;
    active.current = null;
    ticket?.sending?.abort();
    ticket?.browser?.dispose();
    setView(undefined);
    setAttaching(false);
    setSelected(undefined);
  }, []);
  /** Keep only the removable card; its rows can no longer be sent. */
  const retire = useCallback((ticket: Ticket) => {
    if (active.current !== ticket) return;
    active.current = { retired: true };
    ticket.sending?.abort();
  }, []);
  const observe = useCallback(() => {
    if (active.current && !current('display')) clear();
  }, [current, clear]);
  const suspend = useCallback(() => {
    const ticket = active.current;
    ticket?.browser?.suspend();
    if (ticket) ticket.attaching = false;
    setAttaching(false);
  }, []);
  const deleted = useCallback(
    (ids?: ReadonlySet<string>) => {
      const ticket = active.current;
      if (ticket?.browser) ticket.browser.removed(ids);
      const { pin, sources } = ticket ?? {};
      if (!ticket || !pin) return;
      if (ids) {
        if ([...ids].some(item => sources?.has(item))) retire(ticket);
        return;
      }
      pin
        .hold()
        .then(witness => {
          witness?.dispose();
          if (pin.retired()) retire(ticket);
        })
        .catch(() => {});
    },
    [retire],
  );
  useReferencePickerLifecycle({
    store,
    enabled,
    observe,
    clear,
    suspend,
    deleted,
  });

  const open = () => {
    if (active.current || !current()) return;
    Keyboard.dismiss();
    const ticket: Ticket = {};
    const browser: HealthRecordBrowser = createHealthRecordBrowser(
      state => {
        if (active.current === ticket && ticket.browser)
          setView({ browser, state });
      },
      () => active.current === ticket && current(),
    );
    ticket.browser = browser;
    active.current = ticket;
    setView({ browser, state: browser.state() });
    browser.load();
  };

  const attach = async () => {
    const ticket = active.current;
    const browser = ticket?.browser;
    const owner = browser?.owner();
    if (!ticket || !browser || !owner || ticket.attaching || !current()) return;
    const entries = [...browser.state().checked.values()];
    ticket.attaching = true;
    setAttaching(true);
    const pin = pinHealthRecords(
      owner.database,
      entries.map(({ kind, record }) => ({
        kind,
        id: record.id,
        revision: fingerprint(record),
      })),
      () => active.current === ticket && owner.current(),
    );
    const witness = await pin.hold().catch(() => undefined);
    witness?.dispose();
    // A pause, dismissal or a newer attempt owns the picker now.
    if (active.current !== ticket || !ticket.attaching) return;
    ticket.attaching = false;
    setAttaching(false);
    if (!witness || !current()) {
      browser.refused(pin.retired());
      return;
    }
    browser.dispose();
    ticket.browser = undefined;
    ticket.pin = pin;
    ticket.sources = new Set(
      entries.flatMap(({ record }) => [
        record.id,
        ...record.provenance.sourceRecordIds,
      ]),
    );
    setSelected({ label: healthRecordChoiceLabel(entries.length) });
    setView(undefined);
  };

  const dispatch = async (
    ticket: Ticket,
    pin: PinnedHealthRecords,
    label: string,
    text: string,
    onSend: ConversationScreenProps['onSend'],
  ) => {
    const controller = new AbortController();
    ticket.sending = controller;
    ticket.sentRevision = live.current.modelRevision;
    const replied = await sendSelectedHealthRecords({
      store,
      id,
      text,
      onSend,
      pin,
      label,
      signal: controller.signal,
      current: () => active.current === ticket && current(),
    }).catch(() => false);
    if (active.current !== ticket) return;
    if (replied) return clear();
    ticket.sending = undefined;
    if (!pin.retired()) return;
    retire(ticket);
    Alert.alert(t('ragConversation.health.blocked'));
  };

  return {
    open,
    clear,
    selected,
    busy: !!view,
    /** True means this tap belongs to the attachment, even when it is refused. */
    intercept(onSend: ConversationScreenProps['onSend']) {
      const ticket = active.current;
      if (!ticket) return false;
      if (ticket.retired) Alert.alert(t('ragConversation.health.blocked'));
      const text = store
        .getSnapshot()
        .sessions.find(session => session.id === id)
        ?.draft.trim();
      if (selected && ticket.pin && !ticket.sending && text && current())
        dispatch(ticket, ticket.pin, selected.label, text, onSend);
      return true;
    },
    surface: view ? (
      <HealthRecordPickerSheet
        {...view}
        attaching={attaching}
        attach={attach}
        close={clear}
      />
    ) : null,
    card: selected
      ? {
          kind: 'health' as const,
          title: selected.label,
          removeLabel: t('ragConversation.health.remove', {
            label: selected.label,
          }),
          onRemove: clear,
        }
      : undefined,
  };
}
