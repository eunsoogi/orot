import { useCallback, useEffect, useRef, useState } from 'react';
import type { Appointment, AppointmentRepository } from '@orot/storage';
import {
  resolveAppointmentReminderTarget,
  type AppointmentReminderTarget,
} from '../appointmentReminders/reminderPlan';
import {
  appointmentRepositoryOwnerKey,
  isCurrentAppointmentRepository,
} from '../storage/appointmentRepositoryOwner';
import { subscribeLocalDataClear } from '../storage/localDataClearEvents';
import { subscribeAppointmentChanges } from './appointmentChangeEvents';

const empty: Appointment[] = [];

/** Retain the last authorized snapshot for the mounted repository slot. Focus
 * is only initial/deferred admission; actual commits and clears drive reloads. */
export function useRetainedAppointmentList({
  active,
  repository,
  initialReminderTarget,
}: {
  active: boolean;
  repository: AppointmentRepository;
  initialReminderTarget?: AppointmentReminderTarget;
}) {
  const ownerKey = appointmentRepositoryOwnerKey(repository);
  const [snapshot, setSnapshot] = useState<{
    ownerKey: number;
    rows: Appointment[];
  }>();
  const [manualSelectionId, setManualSelectionId] = useState<string | null>(
    null,
  );
  const [loading, setLoading] = useState(true);
  const [readError, setReadError] = useState(false);
  const pendingReminder = useRef(initialReminderTarget);
  const generation = useRef(0);
  const admitted = useRef<number | undefined>(undefined);
  const live = useRef({ active, repository, ownerKey });
  live.current = { active, repository, ownerKey };
  const writes = useRef(
    new Map<
      number,
      {
        count: number;
        refresh: boolean;
        preferred?: string;
      }
    >(),
  );
  const invalidate = useCallback(() => {
    ++generation.current;
    admitted.current = undefined;
    setSnapshot(undefined);
  }, []);
  const reload = useCallback(
    async (preferredSelectionId?: string) => {
      const requested = live.current.repository;
      const owns = () =>
        live.current.ownerKey === ownerKey &&
        isCurrentAppointmentRepository(requested) &&
        isCurrentAppointmentRepository(live.current.repository);
      if (!owns()) return;
      const ticket = ++generation.current;
      admitted.current = ownerKey;
      const current = () => ticket === generation.current && owns();
      setLoading(true);
      setReadError(false);
      try {
        const rows = await requested.list();
        if (!current()) return;
        const reminder = resolveAppointmentReminderTarget(
          pendingReminder.current,
          rows,
          Date.now(),
        );
        pendingReminder.current = undefined;
        setSnapshot({ ownerKey, rows });
        setManualSelectionId(previous => {
          if (previous && rows.some(appointment => appointment.id === previous))
            return previous;
          return preferredSelectionId &&
            rows.some(appointment => appointment.id === preferredSelectionId)
            ? preferredSelectionId
            : (reminder?.id ?? null);
        });
      } catch {
        if (current()) setReadError(true);
      } finally {
        if (current()) setLoading(false);
      }
    },
    [ownerKey],
  );
  useEffect(() => {
    if (active && admitted.current !== ownerKey)
      reload().catch(() => undefined);
  }, [active, ownerKey, reload]);
  useEffect(() => {
    const current = () =>
      live.current.ownerKey === ownerKey &&
      isCurrentAppointmentRepository(live.current.repository);
    const clear = subscribeLocalDataClear(() => {
      if (!current()) return;
      pendingReminder.current = undefined;
      setManualSelectionId(null);
      invalidate();
      reload().catch(() => undefined);
    });
    const changed = subscribeAppointmentChanges(source => {
      if (!current() || appointmentRepositoryOwnerKey(source) !== ownerKey)
        return;
      invalidate();
      const write = writes.current.get(ownerKey);
      if (write) write.refresh = true;
      else if (live.current.active) reload().catch(() => undefined);
    });
    return () => {
      generation.current += 1;
      if (admitted.current === ownerKey) admitted.current = undefined;
      clear();
      changed();
    };
  }, [invalidate, ownerKey, reload]);

  /** The source notifier also sees our local write. Coalesce its refresh with
   * that write's own re-read. A real external commit observed during a failed
   * local write still leaves pending refresh work. */
  async function mutate<T>(
    write: () => Promise<T>,
    selection?: (result: T) => string | undefined,
  ): Promise<T> {
    const work: { count: number; refresh: boolean; preferred?: string } =
      writes.current.get(ownerKey) ?? { count: 0, refresh: false };
    writes.current.set(ownerKey, work);
    work.count++;
    try {
      const result = await write();
      const preferred = selection?.(result);
      work.refresh = true;
      if (preferred) work.preferred = preferred;
      return result;
    } finally {
      work.count--;
      if (!work.count) {
        writes.current.delete(ownerKey);
        if (work.refresh) await reload(work.preferred);
      }
    }
  }

  return {
    appointments:
      snapshot?.ownerKey === ownerKey &&
      isCurrentAppointmentRepository(repository)
        ? snapshot.rows
        : empty,
    manualSelectionId,
    setManualSelectionId,
    loading: loading || admitted.current !== ownerKey,
    readError,
    reload,
    mutate,
  };
}
