import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { AppState } from 'react-native';
import type { Appointment } from '@orot/storage';
import type { AiFeatureServices } from '../aiFeatures/integration/featureServices';
import type { SavedVisitQuestionsLoadState } from '../aiFeatures/integration/savedVisitQuestions';
import { subscribeReviewedQuestionCommit } from '../agent/visitQuestions/reviewedQuestionCommits';
import { subscribeAppointmentChanges } from '../appointments/appointmentChangeEvents';
import { bindLocalEncounterProtection } from '../encounterReview/localEncounterProtection';
import { conversationExecutionNative } from '../ragConversation/conversationExecutionNative';
import {
  subscribeLocalDataClear,
  subscribeLocalSourceDeletion,
} from '../storage/localDataClearEvents';
import type { AppointmentReminderRuntime } from './AppointmentReminderContext';
import { resolveAppointmentReminderTarget } from './reminderPlan';

/** Retain only a settled, unchanged target with the same native protection generation. */
export function useAppointmentPreparation({
  focused,
  routeKey,
  runtime,
  loadSavedQuestions,
  coverageGeneration,
  retainOnResume,
}: {
  readonly focused: boolean;
  readonly coverageGeneration?: number;
  readonly retainOnResume: boolean;
  readonly routeKey: string;
  readonly runtime: AppointmentReminderRuntime | null;
  readonly loadSavedQuestions?: AiFeatureServices['loadSavedVisitQuestions'];
}) {
  const [state, setState] = useState<{
    appointment: Appointment;
    saved: SavedVisitQuestionsLoadState;
    coverageGeneration?: number;
  } | null>(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => setAttempt(value => value + 1), []);
  const visible = useRef(focused);
  visible.current = focused;
  const reconcile = useRef<(() => void) | undefined>(undefined);
  useEffect(() => {
    setState(null);
    setError(false);
    let generation = 0;
    let foreground =
      AppState.currentState !== 'inactive' &&
      AppState.currentState !== 'background';
    let protectedData = true;
    let wasVisible = visible.current;
    let pending = false;
    const native = conversationExecutionNative();
    let published:
      | {
          appointment: Appointment;
          proof: ReturnType<typeof bindLocalEncounterProtection>;
        }
      | undefined;
    const target = (appointments: readonly Appointment[]) => {
      const homeId = runtime?.overviewPreparationTargets.get(routeKey);
      // An explicitly selected appointment remains the workspace owner after the visit.
      if (homeId)
        return appointments.find(
          appointment =>
            appointment.id === homeId && appointment.status !== 'cancelled',
        );
      return resolveAppointmentReminderTarget(
        runtime?.targets.get(routeKey),
        appointments,
        Date.now(),
      );
    };
    async function load() {
      if (!visible.current || !foreground || !protectedData || pending) return;
      pending = true;
      const revision = ++generation;
      const current = () =>
        revision === generation &&
        visible.current &&
        foreground &&
        protectedData;
      const proof = bindLocalEncounterProtection(native);
      const witness = proof ?? (native?.bridgeAvailable ? native : null);
      const confirm = () =>
        witness ? witness.protectedDataAvailable() : Promise.resolve(true);
      try {
        if (!(await confirm()) || !current())
          throw new Error('Preparation protection unavailable.');
        if (!runtime || !loadSavedQuestions)
          throw new Error('Preparation unavailable.');
        const appointment = target(await runtime.list());
        if (!current()) return;
        if (!appointment) throw new Error('Stale appointment.');
        const saved = await loadSavedQuestions(appointment.id);
        if (!current()) return;
        // A local edit or expiry may race the restoration; never publish for another visit.
        const latest = target(await runtime.list());
        if (
          !latest ||
          latest.effectiveAt !== appointment.effectiveAt ||
          saved.appointmentId !== appointment.id
        )
          throw new Error('Stale preparation.');
        if (!(await confirm()))
          throw new Error('Preparation protection changed.');
        if (current()) {
          published = { appointment: latest, proof };
          setState({ appointment: latest, saved, coverageGeneration });
        }
      } catch {
        if (current()) setError(true);
      } finally {
        if (revision === generation) pending = false;
      }
    }
    function discard() {
      generation++;
      pending = false;
      published = undefined;
      setState(null);
      setError(false);
    }
    function refresh() {
      discard();
      load().catch(() => undefined);
    }
    const clear = subscribeLocalDataClear(refresh);
    const deleteSource = subscribeLocalSourceDeletion(refresh);
    const appointmentChanged = subscribeAppointmentChanges(refresh);
    const appointmentId =
      runtime?.overviewPreparationTargets.get(routeKey) ??
      runtime?.targets.get(routeKey)?.appointmentId;
    const stopQuestionUpdates = appointmentId
      ? subscribeReviewedQuestionCommit(appointmentId, refresh)
      : undefined;
    const protection = native?.bridgeAvailable
      ? native.subscribe(event => {
          if (
            event.kind !== 'protectedData' ||
            event.available === protectedData
          )
            return;
          protectedData = event.available;
          if (!protectedData) discard();
          else if (!published) load().catch(() => undefined);
        })
      : undefined;
    const subscription = AppState.addEventListener('change', next => {
      const active = next === 'active';
      if (active === foreground) return;
      foreground = active;
      if (!active) {
        // Unfinished results cannot publish in the background.
        generation++;
        pending = false;
      } else {
        const snapshot = published;
        if (
          !retainOnResume ||
          !snapshot?.proof ||
          !target([snapshot.appointment])
        ) {
          // An absent proof cannot retain a settled result. Expiry also retires it.
          refresh();
          return;
        }
        const revision = generation;
        snapshot.proof
          .protectedDataAvailable()
          .then(unchanged => {
            // A missed lock/unlock rotates the native generation independent of JS events.
            if (
              !unchanged &&
              foreground &&
              revision === generation &&
              published === snapshot
            )
              refresh();
          })
          .catch(() => {
            if (foreground && revision === generation && published === snapshot)
              refresh();
          });
      }
    });
    reconcile.current = () => {
      if (visible.current === wasVisible) return;
      wasVisible = visible.current;
      if (!wasVisible) {
        // Back keeps this owner and its editor. Only unfinished reads retire
        // when a child covers the route.
        if (pending) {
          generation++;
          pending = false;
        }
      } else if (!published) {
        load().catch(() => undefined);
      } else if (!target([published.appointment])) {
        // A reminder-scoped workspace expires even while a child covers it.
        // The settled appointment is enough to check expiry without a query.
        discard();
        setError(true);
      }
    };
    load().catch(() => undefined);
    return () => {
      reconcile.current = undefined;
      generation++;
      subscription.remove();
      protection?.();
      clear();
      deleteSource();
      appointmentChanged();
      stopQuestionUpdates?.();
    };
  }, [
    runtime,
    routeKey,
    loadSavedQuestions,
    attempt,
    coverageGeneration,
    retainOnResume,
  ]);
  useLayoutEffect(() => reconcile.current?.(), [focused]);
  return { state, error, retry };
}
