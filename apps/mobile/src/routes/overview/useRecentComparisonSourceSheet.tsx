import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import type { EvidenceReference } from '@orot/agent-runtime';
import { EvidenceSourceDetailScreen } from '../../aiFeatures/integration/EvidenceSourceDetailScreen';
import { PersonalSourceSheet } from '../../aiFeatures/integration/PersonalSourceSheet';
import { subscribeToAppStateChanges } from '../../appEntry/appForeground';
import type {
  OverviewComparisonSource,
  OverviewComparisonSourceReader,
} from './overviewComparisonSource';

/** One sheet owner for the retained Recent Changes route, including two
 * source buttons hit before React commits the first sheet. */
export function useRecentComparisonSourceSheet(
  current: () => boolean,
  readSource: OverviewComparisonSourceReader | undefined,
) {
  type Slot = { source: OverviewComparisonSource; instance: number };
  const [selected, setSelected] = useState<Slot>();
  const active = useRef<Slot | undefined>(undefined);
  const sequence = useRef(0);
  const close = useCallback((slot: Slot) => {
    if (active.current !== slot) return;
    active.current = undefined;
    setSelected(undefined);
  }, []);
  const open = (source: OverviewComparisonSource) => {
    if (
      !active.current &&
      readSource &&
      current() &&
      source.ownerCurrent() &&
      AppState.currentState === 'active'
    ) {
      const slot = { source, instance: ++sequence.current };
      active.current = slot;
      setSelected(slot);
    }
  };
  const reader = useCallback(
    async (reference: EvidenceReference, signal: AbortSignal) => {
      const live = () =>
        !!selected &&
        active.current === selected &&
        current() &&
        selected.source.ownerCurrent();
      if (
        !live() ||
        !selected ||
        !readSource ||
        signal.aborted ||
        reference !== selected.source.reference
      )
        return { status: 'unavailable' as const };
      const result = await readSource(selected.source, signal, live);
      return live() && !signal.aborted
        ? result
        : { status: 'unavailable' as const };
    },
    [current, readSource, selected],
  );

  useEffect(() => {
    const phase = subscribeToAppStateChanges(next => {
      if (
        next === 'active' &&
        active.current &&
        (!current() || !active.current.source.ownerCurrent())
      )
        close(active.current);
    });
    return () => {
      active.current = undefined;
      phase.remove();
    };
  }, [close, current]);
  const visible =
    !!selected &&
    active.current === selected &&
    current() &&
    selected.source.ownerCurrent();
  return {
    open,
    visible,
    sheet: visible ? (
      <PersonalSourceSheet
        key={selected.instance}
        close={() => close(selected)}
      >
        <EvidenceSourceDetailScreen
          sheet
          reference={selected.source.reference}
          readSource={reader}
          onBack={() => close(selected)}
        />
      </PersonalSourceSheet>
    ) : null,
  };
}
