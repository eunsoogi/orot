import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Appointment, AppointmentRepository } from '@orot/storage';
import type { RecordingSourceRecord } from '../recording/recordingTypes';
import { AppState } from 'react-native';
import { hasCanonicalAppointmentChangeEvents } from '../appointmentReminders/AppointmentReminderContext';
import { subscribeAppointmentChanges } from '../appointments/appointmentChangeEvents';
import {
  subscribeLocalDataClear,
  subscribeLocalSourceDeletion,
} from '../storage/localDataClearEvents';
import {
  appointmentDisplayUntil,
  selectNextAppointment,
} from './nextAppointment';

export type LibraryLoadState = 'loading' | 'ready' | 'failed';

/** Loads only persisted local summaries used by the Overview and Records roots. */
export function useAppOverviewData(
  loadAppointments: () => Promise<AppointmentRepository>,
  loadRecordings: () => Promise<readonly RecordingSourceRecord[]>,
  overviewActive = true,
  recordingsActive = overviewActive,
  eagerRecordingSnapshot = true,
) {
  const [appointmentRepository, setAppointmentRepository] =
    useState<AppointmentRepository | null>(null);
  const [appointments, setAppointments] = useState<readonly Appointment[]>([]);
  const [appointmentState, setAppointmentState] =
    useState<LibraryLoadState>('loading');
  const [appointmentRefreshing, setAppointmentRefreshing] = useState(false);
  const [recordings, setRecordings] = useState<
    readonly RecordingSourceRecord[]
  >([]);
  const [recordingState, setRecordingState] =
    useState<LibraryLoadState>('loading');
  const activeRef = useRef(false);
  const appointmentRequest = useRef(0);
  const appointmentPending = useRef<number | undefined>(undefined);
  const appointmentSettled = useRef(false);
  const appointmentOwner = useRef<typeof loadAppointments | undefined>(
    undefined,
  );
  const overviewVisible = useRef(overviewActive);
  overviewVisible.current = overviewActive;
  const observedAppointments =
    hasCanonicalAppointmentChangeEvents(loadAppointments);
  const recordingRequest = useRef(0);
  const previousOverviewActive = useRef(overviewActive);
  const previousRecordingsActive = useRef(recordingsActive);
  const recordingReaderEnabled = useRef(false);
  recordingReaderEnabled.current = eagerRecordingSnapshot || recordingsActive;
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    // Refresh at the nearest end boundary and on foreground; retained Overview scenes must not freeze their clock.
    // An intervening data refresh must not restart a delay measured from an older minute tick.
    const schedulingTime = Date.now();
    const nextBoundary = Math.min(
      ...appointments
        .map(appointmentDisplayUntil)
        .filter(time => time > schedulingTime),
    );
    const timer = setTimeout(
      () => setNow(Date.now()),
      Math.max(1, Math.min(60_000, nextBoundary - schedulingTime)),
    );
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active') setNow(Date.now());
    });
    return () => {
      clearTimeout(timer);
      subscription.remove();
    };
  }, [appointments, now]);

  const refreshAppointments = useCallback(
    async (preserveSettled = false) => {
      const request = ++appointmentRequest.current;
      appointmentPending.current = request;
      if (activeRef.current) {
        setAppointmentRefreshing(true);
        setAppointmentState(current =>
          preserveSettled && current === 'ready' ? 'ready' : 'loading',
        );
      }
      try {
        const repository = await loadAppointments();
        if (!activeRef.current || request !== appointmentRequest.current)
          return;
        const next = await repository.list();
        if (!activeRef.current || request !== appointmentRequest.current)
          return;
        appointmentOwner.current = loadAppointments;
        appointmentSettled.current = true;
        setAppointmentRepository(repository);
        setAppointments(next);
        // Select against receipt time, including visits that have already ended.
        setNow(Date.now());
        setAppointmentState('ready');
      } catch {
        if (activeRef.current && request === appointmentRequest.current) {
          if (appointmentOwner.current !== loadAppointments) {
            setAppointmentRepository(null);
            setAppointments([]);
          }
          appointmentOwner.current = loadAppointments;
          appointmentSettled.current = false;
          setAppointmentState('failed');
        }
      } finally {
        if (appointmentPending.current === request) {
          appointmentPending.current = undefined;
          if (activeRef.current && request === appointmentRequest.current)
            setAppointmentRefreshing(false);
        }
      }
    },
    [loadAppointments],
  );
  const refreshRecordings = useCallback(async () => {
    // Only Overview still owns the baseline snapshot in the built-in app.
    if (!recordingReaderEnabled.current) return;
    const request = ++recordingRequest.current;
    if (activeRef.current) setRecordingState('loading');
    try {
      const next = await loadRecordings();
      if (
        !activeRef.current ||
        !recordingReaderEnabled.current ||
        request !== recordingRequest.current
      )
        return;
      setRecordings(next);
      setRecordingState('ready');
    } catch {
      if (
        activeRef.current &&
        recordingReaderEnabled.current &&
        request === recordingRequest.current
      )
        setRecordingState('failed');
    }
  }, [loadRecordings]);

  useEffect(() => {
    activeRef.current = true;
    appointmentSettled.current = false;
    refreshAppointments().catch(() => undefined);
    refreshRecordings().catch(() => undefined);
    const invalidateRecordings = () => {
      // The event does not name the source. Drop the snapshot until storage confirms surviving rows.
      recordingRequest.current += 1;
      setRecordings([]);
      refreshRecordings();
    };
    const unsubscribeDeletion = subscribeLocalSourceDeletion(
      invalidateRecordings,
      'local',
    );
    const unsubscribeAppointments = observedAppointments
      ? subscribeAppointmentChanges(() => {
          // A real commit revokes in-flight reads even when Overview is hidden.
          appointmentSettled.current = false;
          appointmentRequest.current += 1;
          appointmentPending.current = undefined;
          setAppointmentRefreshing(false);
          setAppointments([]);
          setAppointmentState('loading');
          if (overviewVisible.current) refreshAppointments();
        })
      : undefined;
    const unsubscribeClear = subscribeLocalDataClear(() => {
      appointmentSettled.current = false;
      setAppointmentRepository(null);
      setAppointments([]);
      refreshAppointments();
      invalidateRecordings();
    });
    return () => {
      activeRef.current = false;
      appointmentRequest.current += 1;
      recordingRequest.current += 1;
      unsubscribeClear();
      unsubscribeDeletion();
      unsubscribeAppointments?.();
    };
  }, [observedAppointments, refreshAppointments, refreshRecordings]);

  useEffect(() => {
    // Only a canonical source with complete postcommit notifications may
    // retain successful data (including empty) across ordinary tab changes.
    if (
      overviewActive &&
      !previousOverviewActive.current &&
      (!observedAppointments ||
        (!appointmentSettled.current &&
          appointmentPending.current === undefined))
    )
      refreshAppointments(true).catch(() => undefined);
    if (recordingsActive && !previousRecordingsActive.current)
      refreshRecordings().catch(() => undefined);
    previousRecordingsActive.current = recordingsActive;
    previousOverviewActive.current = overviewActive;
    // OS foreground is not a tab change. The clock above catches elapsed
    // time without rereading the settled appointment and recording snapshots.
  }, [
    observedAppointments,
    overviewActive,
    recordingsActive,
    refreshAppointments,
    refreshRecordings,
  ]);

  const nextAppointment = useMemo(
    () => selectNextAppointment(appointments, now),
    [appointments, now],
  );

  const currentAppointmentOwner = appointmentOwner.current === loadAppointments;
  return {
    appointmentRepository: currentAppointmentOwner
      ? appointmentRepository
      : null,
    appointmentState: currentAppointmentOwner
      ? appointmentState
      : ('loading' as const),
    // Before the tab-return effect starts an unobserved source's reread,
    // retained card data is visible but cannot authorize a quick visit action.
    appointmentVerificationPending:
      appointmentRefreshing ||
      (!observedAppointments &&
        overviewActive &&
        !previousOverviewActive.current),
    nextAppointment: currentAppointmentOwner ? nextAppointment : null,
    recordings,
    recordingState,
    refreshAppointments,
    refreshRecordings,
  };
}
