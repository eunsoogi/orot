import { useEffect, useRef, type RefObject } from 'react';
import { AppState } from 'react-native';
import { subscribeRecentMaterialChanges } from '../storage/agentMemoryVisibilityEvents';
import type { GeneratedReportDetailPresentationState } from './GeneratedReportDetailPresentation';
import type { RefreshSelection } from './refreshOwnedGeneratedReport';
import type { GeneratedReportRow } from './types';

/** A displayed report is not rechecked on every database write. Source
 * deletions and data clears reach it through useRetainedRouteDataAccess. A
 * committed saved-material or memory change, which can cascade into this
 * report, rereads it in place: a removed report becomes unavailable, a kept
 * one stays visible, and a genuine read failure still shows as a failure.
 * A change committed while the detail is covered or backgrounded is kept and
 * reread once on return, so a deleted report never stays visible. */
export function useCommittedReportReread({
  row,
  active,
  activeRef,
  started,
  stateRef,
  request,
  canAccess,
  read,
  readRef,
}: {
  row: GeneratedReportRow;
  active: boolean;
  activeRef: RefObject<boolean>;
  started: RefObject<boolean>;
  stateRef: RefObject<GeneratedReportDetailPresentationState>;
  request: RefObject<AbortController | null>;
  canAccess: () => boolean;
  read: (refresh?: RefreshSelection) => Promise<void>;
  readRef: RefObject<() => void>;
}) {
  const pending = useRef(false);
  const reread = useRef<() => void>(() => {});
  reread.current = () => {
    if (!started.current) return;
    if (!activeRef.current || !canAccess()) {
      pending.current = true;
      return;
    }
    pending.current = false;
    if (stateRef.current.status !== 'ready') {
      if (request.current) readRef.current();
      return;
    }
    read({
      keepVisible: true,
      verify: async () => true,
      claim: () => {},
    }).catch(() => undefined);
  };
  useEffect(() => {
    // Conversation reports already invalidate on conversation visibility.
    if (row.origin === 'conversation') return;
    return subscribeRecentMaterialChanges(() => reread.current());
  }, [row.origin]);
  useEffect(() => {
    if (pending.current && active && canAccess()) reread.current();
  });
  useEffect(() => {
    const subscription = AppState.addEventListener('change', next => {
      if (next === 'active' && pending.current) reread.current();
    });
    return () => subscription.remove();
  }, []);
}
