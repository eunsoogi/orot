import { isCurrentAppointmentRepository } from '../storage/appointmentRepositoryOwner';
import { useEffect, useRef, useState } from 'react';
import { useInferenceConsent } from '../agent/execution/useInferenceConsent';
import { medicalAppointmentCopy as copy } from './copy.ko';
import { classifyCalendarEventsIncrementally } from './incrementalCalendarClassification';
import { classificationFailureMessage } from './classificationFailure';
import type { CandidateReview } from './classificationWorkflow';
import { MedicalAppointmentReviewView } from './MedicalAppointmentReviewView';
import {
  isConfidentMedical,
  saveCalendarCandidate,
} from './saveCalendarCandidate';

import { subscribeClassificationRevocation } from './subscribeClassificationRevocation';
import type { MedicalAppointmentClassificationScreenProps } from './medicalAppointmentClassificationScreenProps';
/** Import only confidently medical occurrences from the current authorized Calendar view. */
export default function MedicalAppointmentClassificationScreen({
  bridge,
  calendarSync,
  repository,
  selectedProvider,
  recipient,
  executionAllowed = true,
  selectedProviderUnavailable = false,
  onOpenCalendarSettings,
  onOpenProviderSelection,
}: MedicalAppointmentClassificationScreenProps) {
  const { consent, disclosureSheet } = useInferenceConsent();
  const [candidates, setCandidates] = useState<CandidateReview[]>([]);
  const [accessAvailable, setAccessAvailable] = useState(false);
  const [queryComplete, setQueryComplete] = useState(true);
  const [loading, setLoading] = useState(false);
  const [completed, setCompleted] = useState(false);
  const [workCount, setWorkCount] = useState(0);
  const [eventCount, setEventCount] = useState(0);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [savedIds, setSavedIds] = useState<ReadonlySet<string>>(new Set());
  const [message, setMessage] = useState('');
  const activeRun = useRef<AbortController | null>(null);

  const displayProvider =
    selectedProvider?.privacyBoundary === 'on-device'
      ? JSON.stringify([selectedProvider.provider.id, selectedProvider.modelId])
      : selectedProvider;

  const calendarAccessRevoked =
    calendarSync.access === 'denied' ||
    calendarSync.access === 'restricted' ||
    calendarSync.access === 'writeOnly';
  useEffect(() => {
    function retire() {
      activeRun.current?.abort();
      activeRun.current = null;
      setLoading(false);
      setCompleted(false);
      setCandidates([]);
      setEventCount(0);
      setMessage('');
      setWorkCount(0);
      setSavingId(null);
      setSavedIds(new Set());
    }
    retire();
    const unsubscribe = subscribeClassificationRevocation(bridge, retire, () =>
      activeRun.current?.abort(),
    );
    return () => {
      unsubscribe();
      activeRun.current?.abort();
      activeRun.current = null;
    };
  }, [bridge, repository, displayProvider, recipient, calendarAccessRevoked]);

  useEffect(() => {
    if (!executionAllowed) activeRun.current?.abort();
  }, [executionAllowed]);

  const providerReady =
    executionAllowed &&
    isCurrentAppointmentRepository(repository) &&
    selectedProvider?.availability.status === 'available' &&
    Boolean(recipient?.trim());
  const calendarUnavailableMessage = calendarSync.error
    ? copy.calendarSyncError
    : !calendarSync.loading && calendarSync.access !== 'fullAccess'
      ? copy.permissionUnavailable
      : '';

  async function importAppointments() {
    if (activeRun.current) return;
    if (!providerReady || !selectedProvider || !recipient) {
      setMessage(selectedProvider ? copy.providerUnavailable : copy.noProvider);
      return;
    }
    const controller = new AbortController();
    activeRun.current = controller;
    const isCurrent = () =>
      activeRun.current === controller &&
      !controller.signal.aborted &&
      isCurrentAppointmentRepository(repository);
    setCompleted(false);
    setLoading(true);
    setCandidates([]);
    setEventCount(0);
    setSavedIds(new Set());
    setAccessAvailable(false);
    setQueryComplete(true);
    setMessage('');
    try {
      if (calendarSync.loading) {
        setMessage(copy.calendarSyncing);
        return;
      }
      if (calendarSync.error) {
        setMessage(copy.calendarSyncError);
        return;
      }
      const source = {
        access: calendarSync.access ?? 'notDetermined',
        events: calendarSync.events,
        complete: calendarSync.query?.complete === true,
      };
      if (!isCurrent()) return;
      setQueryComplete(source.complete);
      setAccessAvailable(source.access === 'fullAccess');
      setEventCount(source.events.length);
      if (source.access !== 'fullAccess') {
        setMessage(copy.permissionUnavailable);
        return;
      }
      if (!source.events.length && !repository.classificationCache) {
        setMessage(copy.noCandidates);
        return;
      }
      const result = await classifyCalendarEventsIncrementally(
        {
          bridge,
          events: source.events,
          provider: selectedProvider.provider,
          modelId: selectedProvider.modelId,
          recipient,
          remoteProcessing:
            selectedProvider.privacyBoundary === 'selected-context-remote',
          consent,
          signal: controller.signal,
          // Freshness checks must re-read the same window as these events.
          sourceWindow: calendarSync.query,
          onWorkPlan: missingCount => {
            if (!isCurrent()) return;
            setWorkCount(missingCount);
            if (missingCount > 0) setLoading(false);
          },
          onProgress: progress => {
            if (!isCurrent()) return;
            setCandidates([...progress.candidates]);
          },
        },
        repository.classificationCache,
      );
      if (!isCurrent()) return;
      setLoading(false);
      if (result.status === 'empty') {
        setMessage(copy.noCandidates);
        return;
      }
      setCandidates([...result.candidates]);
      // Classification settles before import; unfinished and uncertain rows stay excluded.
      const medical = result.candidates.filter(isConfidentMedical);
      const totals = { saved: 0, unchanged: 0, preserved: 0 };
      let saveFailure = '';
      for (const candidate of medical) {
        if (!isCurrent()) return;
        setSavingId(candidate.candidateId);
        try {
          const outcome = await saveCalendarCandidate(
            candidate,
            repository,
            bridge,
            controller.signal,
          );
          if (!isCurrent()) return;
          if (outcome !== 'stale' && outcome !== 'cancelled')
            totals[outcome] += 1;
          if (outcome === 'saved') {
            setSavedIds(previous =>
              new Set(previous).add(candidate.candidateId),
            );
          } else if (outcome === 'stale') saveFailure = copy.stale;
        } catch {
          saveFailure = copy.saveError;
        }
      }
      if (!isCurrent()) return;
      const summary = medical.length
        ? copy.importSummary(totals)
        : result.candidates.some(
              candidate => candidate.unresolvedCalendarIdentity,
            )
          ? ''
          : copy.noMedical;
      const incomplete = result.status !== 'complete';
      setMessage(
        saveFailure ||
          (incomplete ? classificationFailureMessage(result.failure) : summary),
      );
    } catch {
      if (isCurrent()) setMessage(copy.manualReview);
    } finally {
      if (activeRun.current === controller) {
        activeRun.current = null;
        if (controller.signal.aborted) {
          setCandidates([]);
          setMessage(copy.calendarSyncing);
        }
        setCompleted(true);
        setLoading(false);
        setWorkCount(0);
        setSavingId(null);
      }
    }
  }

  if (!isCurrentAppointmentRepository(repository)) return null;
  return (
    <>
      <MedicalAppointmentReviewView
        onOpenProviderSelection={onOpenProviderSelection}
        provider={selectedProvider}
        providerUnavailable={selectedProviderUnavailable}
        providerReady={providerReady}
        loading={loading}
        completed={completed && !calendarAccessRevoked}
        workCount={workCount}
        accessAvailable={accessAvailable}
        queryComplete={queryComplete}
        message={message || calendarUnavailableMessage}
        eventCount={eventCount}
        candidates={calendarAccessRevoked ? [] : candidates}
        savingId={savingId}
        savedIds={savedIds}
        onImport={importAppointments}
        calendarLoading={calendarSync.loading}
        calendarUnavailable={
          !calendarSync.loading &&
          (calendarSync.error || calendarSync.access !== 'fullAccess')
        }
        onOpenCalendarSettings={onOpenCalendarSettings}
      />
      {disclosureSheet}
    </>
  );
}
