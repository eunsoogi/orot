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
  const [snapshot, setSnapshot] = useState<{
    repository: AppointmentRepository;
    rows: Appointment[];
  }>();
  const [manualSelectionId, setManualSelectionId] = useState<string | null>(
    null,
  );
  const [loading, setLoading] = useState(true);
  const [readError, setReadError] = useState(false);
  const pendingReminder = useRef(initialReminderTarget);
  const generation = useRef(0);
  const admitted = useRef<AppointmentRepository | undefined>(undefined);
  const live = useRef({ active, repository });
  live.current = { active, repository };
  const writes = useRef(
    new Map<
      AppointmentRepository,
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
      const owns = () =>
        live.current.repository === repository &&
        isCurrentAppointmentRepository(repository);
      if (!owns()) return;
      const ticket = ++generation.current;
      admitted.current = repository;
      const current = () => ticket === generation.current && owns();
      setLoading(true);
      setReadError(false);
      try {
        const rows = await repository.list();
        if (!current()) return;
        const reminder = resolveAppointmentReminderTarget(
          pendingReminder.current,
          rows,
          Date.now(),
        );
        pendingReminder.current = undefined;
        setSnapshot({ repository, rows });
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
    [repository],
  );
  useEffect(() => {
    if (active && admitted.current !== repository)
      reload().catch(() => undefined);
  }, [active, repository, reload]);
  useEffect(() => {
    const current = () => live.current.repository === repository;
    const clear = subscribeLocalDataClear(() => {
      if (!current()) return;
      pendingReminder.current = undefined;
      setManualSelectionId(null);
      invalidate();
      reload().catch(() => undefined);
    });
    const changed = subscribeAppointmentChanges(source => {
      if (
        !current() ||
        appointmentRepositoryOwnerKey(source) !==
          appointmentRepositoryOwnerKey(repository)
      )
        return;
      invalidate();
      const write = writes.current.get(repository);
      if (write) write.refresh = true;
      else if (live.current.active) reload().catch(() => undefined);
    });
    return () => {
      generation.current += 1;
      if (admitted.current === repository) admitted.current = undefined;
      clear();
      changed();
    };
  }, [invalidate, reload, repository]);

  /** The source notifier also sees our local write. Coalesce its refresh with
   * that write's own re-read. A real external commit observed during a failed
   * local write still leaves pending refresh work. */
  async function mutate<T>(
    write: () => Promise<T>,
    selection?: (result: T) => string | undefined,
  ): Promise<T> {
    const work: { count: number; refresh: boolean; preferred?: string } =
      writes.current.get(repository) ?? { count: 0, refresh: false };
    writes.current.set(repository, work);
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
        writes.current.delete(repository);
        if (work.refresh) await reload(work.preferred);
      }
    }
  }

  return {
    appointments:
      snapshot?.repository === repository &&
      isCurrentAppointmentRepository(repository)
        ? snapshot.rows
        : empty,
    manualSelectionId,
    setManualSelectionId,
    loading: loading || admitted.current !== repository,
    readError,
    reload,
    mutate,
  };
}
