import { useLayoutEffect, useRef, useState } from 'react';
import type { HealthKitAutoSyncFeature } from '../healthkit/autoSyncCheckpoint';
import type { HealthKitAutoSyncNotice } from '../healthkit/autoSyncSettings';

/** A checkbox press is an explicit save. Display changes only on a durable
 * receipt, and navigation waits only for that write, not for the native prompt. */
export function useSettingsHealthSelection({
  enabled,
  selected,
  canAct,
  saveSelection,
  onSelectionCommitted,
}: {
  readonly enabled: boolean;
  readonly selected: readonly HealthKitAutoSyncFeature[];
  readonly canAct: () => boolean;
  readonly saveSelection: (
    features: readonly HealthKitAutoSyncFeature[],
    onSelectionCommitted: () => void,
    canStart: () => boolean,
  ) => Promise<HealthKitAutoSyncNotice>;
  readonly onSelectionCommitted: (
    features: readonly HealthKitAutoSyncFeature[],
  ) => void;
}) {
  const [saving, setSaving] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [notice, setNotice] = useState<HealthKitAutoSyncNotice | null>(null);
  const inFlight = useRef<symbol | null>(null);
  const latest = useRef({ enabled, selected });
  useLayoutEffect(
    () => () => {
      inFlight.current = null;
      latest.current.enabled = false;
    },
    [],
  );
  useLayoutEffect(() => {
    latest.current = { enabled, selected };
  }, [enabled, selected]);

  async function toggle(feature: HealthKitAutoSyncFeature) {
    if (!canAct() || !latest.current.enabled || inFlight.current) return;
    const previous = latest.current.selected;
    const next = previous.includes(feature)
      ? previous.filter(value => value !== feature)
      : [...previous, feature];
    const token = Symbol('health-sync-selection');
    inFlight.current = token;
    setSaving(true);
    setCommitting(true);
    setNotice(null);
    const current = () => inFlight.current === token;
    let committed = false;
    const confirm = () => {
      if (!current() || committed) return;
      committed = true;
      onSelectionCommitted(next);
      setCommitting(false);
    };

    try {
      const outcome = await saveSelection(
        next,
        confirm,
        () => current() && canAct(),
      );
      if (!current()) return;
      if (outcome.status !== 'selection_save_failed') confirm();
      setNotice(outcome);
    } catch {
      if (current())
        setNotice({
          status: committed ? 'retryable' : 'selection_save_failed',
        });
    } finally {
      if (current()) {
        inFlight.current = null;
        setCommitting(false);
        setSaving(false);
      }
    }
  }

  return { committing, notice, saving, toggle };
}
