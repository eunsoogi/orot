import type { AppointmentReminderTarget } from '../appointmentReminders/reminderPlan';
import { useCallback, useMemo, useState } from 'react';
import type { Appointment, AppointmentRepository } from '@orot/storage';
import { t } from '../i18n';
import { useNavigationLeaveStateRegistration } from '../navigation';
import type { NavigationLeaveState } from '../navigation';
import { selectNextAppointment } from '../routes/nextAppointment';
import { useRetainedAppointmentList } from './useRetainedAppointmentList';
import {
  toAppointmentTimestamp,
  toAppointmentTimestampForEdit,
  toLocalAppointmentDateTime,
} from './dateTime';
interface UseAppointmentsScreenStateOptions {
  active: boolean;
  now: number;
  repository: AppointmentRepository;
  initialReminderTarget?: AppointmentReminderTarget;
  onAppointmentsChanged?: () => void;
}
/** Keeps the form and explicit detail choice within their retained appointment screen. */
export function useAppointmentsScreenState({
  active,
  now,
  repository,
  onAppointmentsChanged,
  initialReminderTarget,
}: UseAppointmentsScreenStateOptions) {
  const {
    appointments,
    manualSelectionId,
    setManualSelectionId,
    loading,
    readError,
    reload,
    mutate,
  } = useRetainedAppointmentList({
    active,
    repository,
    ...(initialReminderTarget ? { initialReminderTarget } : {}),
  });
  const setSelectedAppointmentId = useCallback(
    (id: string) => {
      setManualSelectionId(id);
    },
    [setManualSelectionId],
  );
  const [clinicLabel, setClinicLabel] = useState('');
  const [date, setDate] = useState('');
  const [time, setTime] = useState('');
  const [note, setNote] = useState('');
  const [editing, setEditing] = useState<Appointment | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [revision, setRevision] = useState(0);
  const [inputRevision, setInputRevision] = useState(0);
  useNavigationLeaveStateRegistration({
    canLeave: !saving,
    hasUnsavedChanges: formOpen,
    isRecording: false,
    hasOngoingOperation: saving,
    revision,
    inputRevision,
  } satisfies NavigationLeaveState);
  const nextAppointment = useMemo(
    () => selectNextAppointment(appointments, now),
    [appointments, now],
  );
  // A stale reminder target must never fall through to a different appointment.
  const selectedAppointment = useMemo(
    () =>
      appointments.find(appointment => appointment.id === manualSelectionId) ??
      (initialReminderTarget ? null : nextAppointment),
    [appointments, initialReminderTarget, manualSelectionId, nextAppointment],
  );
  const selectedAppointmentId = selectedAppointment?.id ?? null;
  function startNewAppointment() {
    setEditing(null);
    setClinicLabel('');
    setDate('');
    setTime('');
    setNote('');
    setError('');
    setNotice('');
    setFormOpen(true);
    setRevision(current => current + 1);
    setInputRevision(current => current + 1);
  }

  function startEditing(appointment: Appointment) {
    const localTime = toLocalAppointmentDateTime(appointment.effectiveAt);
    // Editing an automatic choice must not pin it if the saved time changes the next visit.
    setEditing(appointment);
    setClinicLabel(appointment.clinicLabel ?? '');
    setDate(localTime.date);
    setTime(localTime.time);
    setNote(appointment.note ?? '');
    setError('');
    setFormOpen(true);
    setRevision(current => current + 1);
    setInputRevision(current => current + 1);
  }

  async function saveAppointment() {
    const effectiveAt = editing
      ? toAppointmentTimestampForEdit(editing.effectiveAt, date, time)
      : toAppointmentTimestamp(date, time);
    if (!clinicLabel.trim()) {
      setError(t('appointments.validation.clinicRequired'));
      return;
    }
    if (!effectiveAt) {
      setError(t('appointments.validation.dateTimeInvalid'));
      return;
    }

    const wasEditing = editing !== null;
    setSaving(true);
    setError('');
    setRevision(current => current + 1);
    const trimmedNote = note.trim();
    try {
      await mutate(
        () =>
          editing
            ? repository.update(editing.id, {
                effectiveAt,
                clinicLabel: clinicLabel.trim(),
                note: trimmedNote || null,
              })
            : repository.create({
                effectiveAt,
                clinicLabel: clinicLabel.trim(),
                ...(trimmedNote ? { note: trimmedNote } : {}),
              }),
        saved => (wasEditing ? undefined : saved.id),
      );
      // Home reads the same repository and refreshes only after the save succeeds.
      onAppointmentsChanged?.();
      setFormOpen(false);
      setNotice(
        wasEditing ? t('appointments.updated') : t('appointments.saved'),
      );
      setEditing(null);
      setRevision(current => current + 1);
    } catch {
      setError(t('appointments.saveError'));
    } finally {
      setSaving(false);
      setRevision(current => current + 1);
    }
  }

  async function cancelAppointment(appointment: Appointment) {
    setError('');
    try {
      await mutate(() => repository.cancel(appointment.id));
      onAppointmentsChanged?.();
      setNotice(t('appointments.cancelled'));
    } catch {
      setError(t('appointments.cancelError'));
    }
  }

  return {
    appointments,
    cancelAppointment,
    clinicLabel,
    date,
    editing,
    error,
    formOpen,
    loading,
    readError,
    note,
    notice,
    saving,
    saveAppointment,
    nextAppointment,
    selectedAppointment,
    selectedAppointmentId,
    setClinicLabel,
    setDate,
    setFormOpen,
    setInputRevision,
    setNote,
    setRevision,
    setSelectedAppointmentId,
    setTime,
    startEditing,
    startNewAppointment,
    time,
    reload,
  };
}
