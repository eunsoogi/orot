import { useCallback, useRef, useState } from 'react';
import { Alert, Keyboard } from 'react-native';
import { fingerprint } from '../aiFeatures/integration/evidenceUtils';
import { t } from '../i18n';
import type { ConversationScreenProps } from './ConversationScreenProps';
import { confirmSelectedSource } from './confirmSelectedSource';
import type { ComposerDocument } from './composerDocuments';
import {
  createHealthRecordBrowser,
  type HealthRecordBrowser,
  type HealthRecordBrowserState,
} from './healthRecordBrowser';
import { healthRecordChoiceLabel } from './healthRecordChoiceRows';
import { HealthRecordPickerSheet } from './HealthRecordPickerSheet';
import { pinHealthRecords } from './pinHealthRecords';
import {
  useComposerDocument,
  type ComposerDocumentScope,
} from './useComposerDocument';
import { useReferencePickerLifecycle } from './useReferencePickerLifecycle';

type Ticket = {
  browser?: HealthRecordBrowser;
  attaching?: boolean;
  /** Who may read the chosen rows: this open picker, later the composer. */
  owns: () => boolean;
};

/** One composer owns the open picker; the attached rows belong to the app. */
export function useHealthRecordPicker(scope: ComposerDocumentScope) {
  const { store, enabled } = scope;
  const held = useComposerDocument('health', scope);
  const { current, documents, stop } = held;
  const [view, setView] = useState<{
    readonly browser: HealthRecordBrowser;
    readonly state: HealthRecordBrowserState;
  }>();
  const [attaching, setAttaching] = useState(false);
  const active = useRef<Ticket | null>(null);
  const close = useCallback(() => {
    const ticket = active.current;
    active.current = null;
    ticket?.browser?.dispose();
    setView(undefined);
    setAttaching(false);
  }, []);
  const suspend = useCallback(() => {
    const ticket = active.current;
    ticket?.browser?.suspend();
    if (ticket) ticket.attaching = false;
    setAttaching(false);
  }, []);
  const deleted = useCallback(
    (ids?: ReadonlySet<string>) => {
      active.current?.browser?.removed(ids);
      const document = documents.find('health');
      if (!document) return;
      const { pin, sources } = document;
      if (ids) {
        if ([...ids].some(item => sources.has(item)))
          documents.retire(document);
        return;
      }
      pin
        .hold()
        .then(witness => {
          witness?.dispose();
          if (pin.retired()) documents.retire(document);
        })
        .catch(() => {});
    },
    [documents],
  );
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

  const open = () => {
    if (active.current || held.document || !current()) return;
    Keyboard.dismiss();
    const ticket: Ticket = {
      owns: () => active.current === ticket && current(),
    };
    const browser: HealthRecordBrowser = createHealthRecordBrowser(
      state => {
        if (active.current === ticket && ticket.browser)
          setView({ browser, state });
      },
      () => ticket.owns(),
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
      () => ticket.owns() && owner.current(),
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
    const document: ComposerDocument<'health'> = {
      kind: 'health',
      pin,
      label: healthRecordChoiceLabel(entries),
      sources: new Set(
        entries.flatMap(({ record }) => [
          record.id,
          ...record.provenance.sourceRecordIds,
        ]),
      ),
    };
    ticket.owns = () => documents.holds(document);
    close();
    documents.add(document);
  };

  const dispatch = async (
    document: ComposerDocument<'health'>,
    onSend: ConversationScreenProps['onSend'],
  ) => {
    const { pin, label } = document;
    await held.send(document, onSend, {
      ready: async () => {
        const witness = await pin.hold();
        const live = witness?.current() === true;
        witness?.dispose();
        return live;
      },
      observe: (signal, isCurrent) => ({
        selectedHealthRecords: {
          records: pin.records,
          signal,
          isCurrent,
          holdRevision: pin.hold,
          confirm: confirmSelectedSource.bind(null, label),
        },
      }),
    });
    if (!documents.holds(document) || !pin.retired()) return;
    documents.retire(document);
    Alert.alert(t('ragConversation.health.blocked'));
  };

  const { document } = held;
  return {
    open,
    close,
    selected: document,
    busy: !!view,
    /** True means this tap belongs to the attachment, even when it is refused. */
    intercept(onSend: ConversationScreenProps['onSend']) {
      if (!document) return !!view;
      if (documents.running(document)) return true;
      if (document.retired) Alert.alert(t('ragConversation.health.blocked'));
      else if (!current()) held.refuse();
      else dispatch(document, onSend).catch(() => {});
      return true;
    },
    surface: view ? (
      <HealthRecordPickerSheet
        {...view}
        attaching={attaching}
        attach={attach}
        close={close}
      />
    ) : null,
    card: document
      ? {
          kind: 'health' as const,
          title: document.label,
          removeLabel: t('ragConversation.health.remove', {
            label: document.label,
          }),
          onRemove: () => documents.remove(document),
        }
      : undefined,
  };
}
