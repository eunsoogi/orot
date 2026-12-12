import type { EvidenceReference } from '@orot/agent-runtime';
import { useEffect, useRef, useState } from 'react';
import { Platform } from 'react-native';
import type {
  OpenDailyReportDetail,
  SavedOverviewDailyReport,
} from './overviewDailyPublication';

export function useDailyReportDetailModal(
  revision: string | undefined,
  visible: SavedOverviewDailyReport | undefined,
  canAct: () => boolean,
  onOpenSource?: (source: EvidenceReference) => void,
  openNative?: OpenDailyReportDetail,
) {
  const [selected, setSelected] = useState<string>();
  const pendingSource = useRef<
    { source: EvidenceReference; revision: string } | undefined
  >(undefined);
  const live = useRef({ revision, visible });
  live.current = { revision, visible };
  const showDetails = selected !== undefined && selected === revision;
  useEffect(() => {
    if (selected !== undefined && selected !== revision) setSelected(undefined);
  }, [revision, selected]);
  const current = () =>
    revision !== undefined &&
    live.current.revision === revision &&
    live.current.visible === visible &&
    canAct();
  const closeDetails = () => setSelected(undefined);
  const openDetails = () => {
    if (!visible || !current()) return;
    const fallback = () => {
      if (current()) setSelected(revision);
    };
    if (!openNative) fallback();
    else
      openNative(visible, current).then(
        result => {
          if (result === 'legacy') fallback();
        },
        () => undefined,
      );
  };
  const openSource = (source: EvidenceReference) => {
    if (revision && current()) {
      if (Platform.OS === 'ios') pendingSource.current = { source, revision };
      closeDetails();
      if (Platform.OS !== 'ios') onOpenSource?.(source);
    }
  };
  const didDismiss = () => {
    const pending = pendingSource.current;
    pendingSource.current = undefined;
    if (pending && pending.revision === revision && current())
      onOpenSource?.(pending.source);
  };
  return {
    selected,
    showDetails,
    openDetails,
    closeDetails,
    openSource,
    didDismiss,
  };
}
