import { useEffect, useRef, useState } from 'react';
import { readInitialOverviewAllHistoryAbsence } from './overviewAllHistoryPresence';

import { currentCanonicalEvidenceOwner } from '../../storage/canonicalEvidenceOwner';

/** One attempt per mounted dashboard. Losing proof never schedules a read. */
export function useInitialOverviewAllHistoryAbsence(eligible: boolean) {
  const [proof, setProof] = useState<{ current: () => boolean }>();
  const protection = useRef<AbortController | undefined>(undefined);
  const database = eligible ? currentCanonicalEvidenceOwner() : undefined;
  useEffect(() => {
    if (!database || protection.current) return;
    const controller = new AbortController();
    protection.current = controller;
    readInitialOverviewAllHistoryAbsence(
      database,
      controller.signal,
      () => currentCanonicalEvidenceOwner() === database,
      current => setProof(current ? { current } : undefined),
    ).catch(() => undefined);
  }, [database]);
  useEffect(() => () => protection.current?.abort(), []);
  return proof?.current() ? 'verified-empty' : undefined;
}
