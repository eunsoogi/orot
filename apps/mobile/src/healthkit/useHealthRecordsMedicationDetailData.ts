import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { HealthObservationCursor } from '@orot/storage';
import {
  subscribeLocalDataClear,
  subscribeLocalSourceDeletion,
} from '../storage/localDataClearEvents';
import { deviceTimeZone } from '../i18n/civilTime';
import type { HealthRecordPeriod } from './healthRecordsLibraryModel';
import { healthRecordPeriodStart } from './healthRecordsLibraryModel';
import { buildHealthRecordsMedicationDetailRows } from './healthRecordsMedicationDetailModel';
import type { HealthRecordsMedicationLoader } from './healthRecordsMedicationLibrary';
import {
  emptyHealthRecordsMedicationData,
  loadEmptyHealthRecordsMedicationData,
} from './healthRecordsMedicationLibrary';

export type HealthRecordsMedicationDetailLoadState =
  'loading' | 'ready' | 'failed';

/** Keeps the existing period-bounded storage reads and cursor paging on the owning route. */
export function useHealthRecordsMedicationDetailData(
  period: HealthRecordPeriod,
  loadMedicationData: HealthRecordsMedicationLoader = loadEmptyHealthRecordsMedicationData,
) {
  const [data, setData] = useState(emptyHealthRecordsMedicationData);
  const [loadState, setLoadState] =
    useState<HealthRecordsMedicationDetailLoadState>('loading');
  const [revision, setRevision] = useState(0);
  const generation = useRef(0);
  const pending = useRef(false);
  const shownSource = useRef<HealthRecordsMedicationLoader>(undefined);
  const [cursor, setCursor] = useState<HealthObservationCursor | null>(null);
  const now = useRef(new Date().toISOString()).current;
  // Later pages keep the period start of the first one, even after travel.
  const [timeZone] = useState(deviceTimeZone);
  const rows = useMemo(
    () => buildHealthRecordsMedicationDetailRows(data, period, now, timeZone),
    [data, now, period, timeZone],
  );

  const reload = useCallback(
    async (after: HealthObservationCursor | null = null) => {
      if (pending.current) return;
      pending.current = true;
      const request = ++generation.current;
      setLoadState('loading');
      try {
        const start = healthRecordPeriodStart(
          period,
          now,
          timeZone,
        )?.toISOString();
        const next = await loadMedicationData({
          cursor: after,
          fromInclusive: start,
          toInclusive: now,
          includeTotals: false,
        });
        if (request !== generation.current) return;
        // Append only distinct rows, retaining the exact loaded page and its bounded cursor.
        setData(previous =>
          after
            ? {
                ...next,
                definitions: [
                  ...new Map(
                    [...previous.definitions, ...next.definitions].map(item => [
                      item.id,
                      item,
                    ]),
                  ).values(),
                ],
                doseEvents: [
                  ...new Map(
                    [...previous.doseEvents, ...next.doseEvents].map(item => [
                      item.id,
                      item,
                    ]),
                  ).values(),
                ],
              }
            : next,
        );
        setCursor(next.nextCursor ?? null);
        setLoadState('ready');
      } catch {
        if (request !== generation.current) return;
        // A failed new period must not keep the previous period's doses.
        if (!after) setData(emptyHealthRecordsMedicationData);
        setLoadState('failed');
      } finally {
        if (request === generation.current) {
          pending.current = false;
          setRevision(value => value + 1);
        }
      }
    },
    [loadMedicationData, now, period, timeZone],
  );

  useEffect(() => {
    const restart = () => {
      generation.current += 1;
      pending.current = false;
      setCursor(null);
      reload();
    };
    const reset = () => {
      // An invalidated page must not keep doses visible if the next read fails.
      setData(emptyHealthRecordsMedicationData);
      restart();
    };
    const unsubscribeClear = subscribeLocalDataClear(reset);
    const unsubscribeDeletion = subscribeLocalSourceDeletion(reset);
    // A period change keeps the doses that also belong to the new period until
    // its own page arrives; another source starts empty.
    const sameSource = shownSource.current === loadMedicationData;
    shownSource.current = loadMedicationData;
    if (sameSource) restart();
    else reset();
    return () => {
      // Ignore pages returned after this period's route has left the screen.
      generation.current += 1;
      pending.current = false;
      unsubscribeClear();
      unsubscribeDeletion();
    };
  }, [reload, loadMedicationData]);

  return { cursor, data, loadState, now, reload, revision, rows };
}
