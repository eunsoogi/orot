import { useEffect, useRef, useState } from 'react';
import {
  readInitialOverviewAllHistoryAbsence,
  watchStoredAbsence,
} from './overviewAllHistoryPresence';
import { useStoredFirstDisplay } from './storedFirstDisplay';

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

/** The launcher says from the first display that it needs records, and keeps
 * saying so until the first record is really stored. */
export function useStoredHistoryAbsence() {
  const empty = useStoredFirstDisplay()?.noHistory === true;
  const [found, setFound] = useState(false);
  useEffect(() => {
    if (!empty) return;
    const database = currentCanonicalEvidenceOwner();
    // Without its owner, nothing could tell when the first record arrives.
    if (!database) return setFound(true);
    const controller = new AbortController();
    watchStoredAbsence(database, controller.signal, () => setFound(true)).catch(
      () => setFound(true),
    );
    return () => controller.abort();
  }, [empty]);
  return empty && !found ? 'verified-empty' : undefined;
}
