import { useEffect, useRef, useState } from 'react';
import type { CheckboxValue } from '../../layout/CheckboxIndicator';
import {
  overseasTransferSelected,
  selectOverseasTransfer,
} from './overseasTransferSelection';
import { useSettingsConsentReadServices } from './SettingsConsentReadServices';

export type DisclosureItem = 'transfer' | 'overseas';
interface Ticks {
  readonly subject: object | null;
  readonly transfer: boolean;
  readonly overseas: boolean;
  /** The item whose full text is open. */
  readonly reading?: DisclosureItem;
  readonly unsaved: boolean;
}
const unticked = { transfer: false, overseas: false, unsaved: false };

/**
 * The items of one consent sheet. A tick belongs to this sheet only: nothing is stored
 * before the approval, and every new subject starts without a tick. The overseas
 * transfer item is shown only while the stored choice is not selected. Its tick is
 * stored first, and nothing is approved when that fails, unless the caller stores it
 * itself after everything else that was agreed to.
 */
export function useDisclosureItems(
  subject: object | null,
  callerStoresOverseas = false,
) {
  const read =
    useSettingsConsentReadServices().overseasTransferSelected ??
    overseasTransferSelected;
  const [stored, setStored] = useState<boolean>();
  const [held, setHeld] = useState<Ticks>({ subject, ...unticked });
  const ticks = held.subject === subject ? held : { subject, ...unticked };
  const shown = useRef<object | null>(null);
  const saving = useRef(false);
  useEffect(() => {
    shown.current = subject;
    return () => {
      shown.current = null;
    };
  }, [subject]);
  useEffect(() => {
    let live = true;
    const show = (selected: boolean) => {
      if (live) setStored(selected);
    };
    // An unreadable choice counts as not selected, as it does for every send.
    read().then(show, () => show(false));
    return () => {
      live = false;
    };
  }, [read]);

  const items: readonly DisclosureItem[] =
    stored === false ? ['transfer', 'overseas'] : ['transfer'];
  const ticked = items.filter(item => ticks[item]).length;
  const all: CheckboxValue =
    ticked > 0 && ticked < items.length ? 'mixed' : ticked > 0;
  const ready = stored !== undefined && all === true;
  const change = (next: Partial<Ticks>) =>
    setHeld(current => ({
      ...(current.subject === subject ? current : { subject, ...unticked }),
      ...next,
    }));
  return {
    items,
    ticks,
    all,
    ready,
    toggle: (item: DisclosureItem) =>
      change({ [item]: !ticks[item], unsaved: false }),
    toggleAll: () => {
      const next = all !== true;
      change({ transfer: next, overseas: next, unsaved: false });
    },
    open: (reading?: DisclosureItem) => change({ reading }),
    async approve(decide: () => void) {
      if (!ready || saving.current) return;
      if (stored || callerStoresOverseas) return decide();
      saving.current = true;
      try {
        await selectOverseasTransfer();
        // A second sheet may follow in this one; it does not ask again.
        setStored(true);
        if (shown.current === subject) decide();
      } catch {
        if (shown.current === subject)
          change({ overseas: false, unsaved: true });
      } finally {
        saving.current = false;
      }
    },
  };
}
export type DisclosureItems = ReturnType<typeof useDisclosureItems>;
