import { useCallback, useEffect, useRef, useState } from 'react';
import { healthRecordPeriodStart } from './healthRecordsLibraryModel';
import { subscribeMedicationImportCommitted } from './medications/importCommitEvents';
import {
  subscribeLocalDataClear,
  subscribeLocalSourceDeletion,
} from '../storage/localDataClearEvents';
import {
  emptyHealthRecordsMedicationData,
  loadEmptyHealthRecordsMedicationData,
  medicationMonthOwner,
  listLocalHealthRecordMedicationData,
  type HealthRecordsMedicationLoader,
} from './healthRecordsMedicationLibrary';

/** Route-owned summary survives category virtualization and keeps rows during a failed refresh. */
export function useHealthRecordsMedicationSummary(
  load: HealthRecordsMedicationLoader = loadEmptyHealthRecordsMedicationData,
  refreshRevision = 0,
) {
  const [data, setData] = useState(emptyHealthRecordsMedicationData);
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>(
    'loading',
  );
  const generation = useRef(0);
  const loadedOwner =
    useRef<ReturnType<typeof medicationMonthOwner>>(undefined);
  const pendingOwners = useRef(new WeakSet<object>());
  const awaiting = useRef(false);
  const reload = useCallback(
    async function readMonth(): Promise<void> {
      const hideRetiredMonth = () => {
        if (loadedOwner.current?.current() === false) {
          loadedOwner.current = undefined;
          setData(emptyHealthRecordsMedicationData);
        }
      };
      const request = ++generation.current;
      hideRetiredMonth();
      awaiting.current = true;
      pendingOwners.current = new WeakSet();
      setStatus('loading');
      try {
        const toInclusive = new Date().toISOString();
        const fromInclusive = healthRecordPeriodStart(
          'month',
          toInclusive,
        )!.toISOString();
        const next = await load({
          fromInclusive,
          toInclusive,
          monthlyTakenOnly: true,
        });
        if (request !== generation.current) return;
        const accepted = next.monthlyTaken;
        const exactWindow =
          accepted?.fromInclusive === fromInclusive &&
          accepted.toInclusive === toInclusive;
        const owner = medicationMonthOwner(next);
        // The protected loader can resolve before a queued callback retires this
        // DB. Neither that retired page nor an ownerless stock result can paint.
        if (
          owner
            ? !owner.current()
            : load === listLocalHealthRecordMedicationData
        ) {
          loadedOwner.current = undefined;
          setData(emptyHealthRecordsMedicationData);
          setStatus('failed');
          return;
        }
        loadedOwner.current = exactWindow ? owner : undefined;
        if (exactWindow && owner && pendingOwners.current.has(owner.owner))
          return readMonth();
        setData({
          ...emptyHealthRecordsMedicationData,
          monthlyTaken: exactWindow
            ? accepted
            : { fromInclusive, toInclusive, status: 'unverified' },
        });
        setStatus('ready');
      } catch {
        if (request === generation.current) {
          hideRetiredMonth();
          setStatus('failed');
        }
      } finally {
        if (request === generation.current) awaiting.current = false;
      }
    },
    [load],
  );
  useEffect(() => {
    reload();
    return () => {
      generation.current += 1;
      // The refresh-revision effect can restart while the previous month is
      // still painted. Keep its owner proof until data is replaced or cleared.
      awaiting.current = false;
    };
  }, [reload, refreshRevision]);
  useEffect(() => {
    const invalidate = () => {
      // Never let an older read restore medication data after a deletion.
      generation.current += 1;
      loadedOwner.current = undefined;
      setData(emptyHealthRecordsMedicationData);
      reload();
    };
    const unsubscribeClear = subscribeLocalDataClear(invalidate);
    const unsubscribeDeletion = subscribeLocalSourceDeletion(invalidate);
    const unsubscribeImport = subscribeMedicationImportCommitted(owner => {
      // Do not interrupt a read for each committed page. Its exact owner
      // drains one follow-up after the current snapshot, even on first attach.
      if (awaiting.current) {
        pendingOwners.current.add(owner);
        return;
      }
      const shown = loadedOwner.current;
      if (shown?.owner === owner && shown.current()) reload();
    });
    return () => {
      unsubscribeClear();
      unsubscribeDeletion();
      unsubscribeImport();
    };
  }, [reload]);
  return { data, status, reload };
}
