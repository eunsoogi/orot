import { readVisitProtectionGeneration } from '../encounterReview/localEncounterProtection';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, StyleSheet, View } from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import type { Appointment } from '@orot/storage';
import type { AiFeatureServices } from '../aiFeatures/integration/featureServiceTypes';
import type { SavedVisitQuestionsLoadState } from '../aiFeatures/integration/savedVisitQuestions';
import {
  AppointmentPreparationSnapshotSurface,
  hasAppointmentPreparationSnapshotSurface,
} from '../appointmentReminders/AppointmentPreparationSnapshotSurface';
import { useAppointmentReminderRuntime } from '../appointmentReminders/AppointmentReminderContext';
import {
  subscribeLocalDataClear,
  subscribeLocalSourceDeletion,
} from '../storage/localDataClearEvents';
import { subscribeAppointmentChanges } from '../appointments/appointmentChangeEvents';
import { subscribeReviewedQuestionCommit } from '../agent/visitQuestions/reviewedQuestionCommits';
import { conversationExecutionNative } from '../ragConversation/conversationExecutionNative';
import { NavigationRouteScrollView } from '../navigation/NavigationRouteScrollView';
import { useNavigationLeaveStateRegistration } from '../navigation';
import { AppText } from '../layout/AppText';
import { AppButton } from '../layout/AppButton';
import { t } from '../i18n';
import { VisitDayQuestionsContent } from './VisitDayQuestionsContent';
import { appColors } from '../layout/appColors';
/** Read only the route-bound appointment; never send saved questions to a model. */
export function VisitDayQuestionsRoute({
  routeKey,
  loadSavedQuestions,
  onOpenPreparation,
}: {
  readonly routeKey: string;
  readonly onOpenPreparation?: () => void;
  readonly loadSavedQuestions?: AiFeatureServices['loadSavedVisitQuestions'];
}) {
  const runtime = useAppointmentReminderRuntime();
  const focused = useIsFocused();
  const [attempt, setAttempt] = useState(0);
  const [foreground, setForeground] = useState(
    AppState.currentState === 'active',
  );
  const [state, setState] = useState<{
    appointment: Appointment;
    saved: SavedVisitQuestionsLoadState;
  } | null>(null);
  const latestCoverage = useRef(0);
  const [actionAdmitted, setActionAdmitted] = useState(false);
  const [coverageGeneration, setCoverageGeneration] = useState<number>();
  const [paintGeneration, setPaintGeneration] = useState<number>();
  const [failed, setFailed] = useState(false);
  const [locked, setLocked] = useState(false);
  const id = runtime?.overviewPreparationTargets.get(routeKey);
  const owner = useMemo(
    () => ({ runtime, id, routeKey, loadSavedQuestions }),
    [runtime, id, routeKey, loadSavedQuestions],
  );
  const mountedOwner = useRef(owner);
  mountedOwner.current = owner;
  const settledOwner = useRef<object | undefined>(undefined);
  const revision = useRef(0);
  const generation = useRef<string | undefined>(undefined);
  const protectedBridge = useMemo(conversationExecutionNative, []);
  const invalidate = useCallback(() => {
    revision.current++;
    settledOwner.current = undefined;
    generation.current = undefined;
    setState(null);
    setPaintGeneration(undefined);
    setActionAdmitted(false);
    setFailed(false);
    setAttempt(value => value + 1);
  }, []);
  const onLocalized = useCallback(
    (next: number) => {
      // Only a fresh read may acknowledge a cover installed after real lock.
      if (next <= latestCoverage.current) return;
      latestCoverage.current = next;
      setCoverageGeneration(next);
      invalidate();
    },
    [invalidate],
  );
  useNavigationLeaveStateRegistration({
    canLeave: true,
    hasUnsavedChanges: false,
    isRecording: false,
    hasOngoingOperation: false,
    revision: 0,
    inputRevision: 0,
  });
  useEffect(() => {
    const clear = subscribeLocalDataClear(invalidate);
    const deleted = subscribeLocalSourceDeletion(invalidate);
    const appointment = subscribeAppointmentChanges(invalidate);
    const reviewed = id && subscribeReviewedQuestionCommit(id, invalidate);
    return () => {
      clear();
      deleted();
      appointment();
      if (reviewed) reviewed();
    };
  }, [id, owner, invalidate]);
  useEffect(() => {
    if (!focused || !foreground || locked || settledOwner.current === owner)
      return;
    let current = true;
    const started = revision.current;
    const valid = () =>
      current &&
      mountedOwner.current === owner &&
      started === revision.current &&
      AppState.currentState === 'active';
    const read = async () => {
      if (!id || !runtime || !loadSavedQuestions)
        throw new Error('Missing visit target.');
      const stamp = await readVisitProtectionGeneration();
      if (
        protectedBridge?.bridgeAvailable &&
        !(await protectedBridge.protectedDataAvailable())
      ) {
        if (valid()) setLocked(true);
        return;
      }
      if (!valid()) return;
      const resolve = async () =>
        (await runtime.list()).find(
          row =>
            row.id === id &&
            (row.status === 'scheduled' || row.status === 'rescheduled'),
        );
      const appointment = await resolve();
      if (!appointment) throw new Error('Visit unavailable.');
      if (!valid()) return;
      const saved = await loadSavedQuestions(id);
      if (!valid()) return;
      const latest = await resolve();
      if (
        !latest ||
        JSON.stringify(latest) !== JSON.stringify(appointment) ||
        saved.appointmentId !== id
      )
        throw new Error('Visit changed.');
      if (stamp && stamp !== (await readVisitProtectionGeneration())) {
        if (valid()) invalidate();
        return;
      }
      if (valid()) {
        settledOwner.current = owner;
        generation.current = stamp;
        setFailed(false);
        setState({ appointment, saved });
        setPaintGeneration(coverageGeneration);
        setActionAdmitted(true);
      }
    };
    read().catch(() => {
      if (valid()) {
        settledOwner.current = owner;
        setFailed(true);
      }
    });
    return () => {
      current = false;
    };
  }, [
    owner,
    id,
    runtime,
    focused,
    foreground,
    locked,
    protectedBridge,
    invalidate,
    loadSavedQuestions,
    attempt,
    coverageGeneration,
  ]);
  useEffect(() => {
    let phase = AppState.currentState;
    let disposed = false;
    let version = 0;
    const subscription = AppState.addEventListener('change', value => {
      if (phase === value) return;
      phase = value;
      const exact = ++version;
      if (value !== 'active') {
        setForeground(false);
        setActionAdmitted(false);
        return;
      }
      const expected = generation.current;
      if (!expected) {
        if (settledOwner.current) invalidate();
        setForeground(true);
        return;
      }
      readVisitProtectionGeneration().then(current => {
        if (disposed || version !== exact) return;
        if (
          generation.current === expected &&
          current !== expected &&
          (current !== undefined || !hasAppointmentPreparationSnapshotSurface)
        )
          invalidate();
        else if (current === expected) setActionAdmitted(true);
        setForeground(true);
      });
    });
    const release = protectedBridge?.bridgeAvailable
      ? protectedBridge.subscribe(event => {
          if (event.kind !== 'protectedData') return;
          setLocked(!event.available);
          if (!event.available) invalidate();
        })
      : undefined;
    return () => {
      disposed = true;
      release?.();
      subscription.remove();
    };
  }, [protectedBridge, invalidate]);
  const blocked = !foreground || !focused || locked;
  const owned = settledOwner.current === owner;
  // UIKit protects an admitted body during a real lock. Until a foreground
  // witness returns, keep its layout and accessibility but withhold new actions.
  const admitted = owned && !locked && state;
  const visible =
    admitted && (!blocked || hasAppointmentPreparationSnapshotSurface)
      ? admitted
      : null;
  return (
    <NavigationRouteScrollView>
      <AppointmentPreparationSnapshotSurface
        testID="visit-day-questions"
        style={styles.container}
        onLocalized={onLocalized}
        presentationGeneration={paintGeneration}
        pointerEvents={blocked ? 'none' : 'auto'}
        accessibilityElementsHidden={!focused}
        importantForAccessibility={focused ? 'auto' : 'no-hide-descendants'}
      >
        <View style={styles.header}>
          <AppText accessibilityRole="header" style={styles.title}>
            {t('visitDayQuestions.title')}
          </AppText>
          <AppText style={styles.subtitle}>
            {t('visitDayQuestions.readOnly')}
          </AppText>
        </View>
        {blocked && !visible ? null : (failed && owned) ||
          visible?.saved.status === 'error' ? (
          <>
            <AppText accessibilityRole="alert">
              {visible?.saved.status === 'error'
                ? visible.saved.message
                : t('appointments.preparation.changed')}
            </AppText>
            <AppButton
              title={t('appointments.preparation.retry')}
              onPress={invalidate}
              testID="visit-day-questions-retry"
            />
          </>
        ) : visible?.saved.status === 'ready' ? (
          <>
            <VisitDayQuestionsContent
              appointment={visible.appointment}
              saved={visible.saved}
            />
            {onOpenPreparation ? (
              <AppButton
                title={t('appointments.preparation.preparationTitle')}
                disabled={blocked || !actionAdmitted}
                onPress={() => {
                  if (
                    !blocked &&
                    actionAdmitted &&
                    AppState.currentState === 'active'
                  )
                    onOpenPreparation();
                }}
              />
            ) : null}
          </>
        ) : (
          <AppText>{t('appointments.preparation.loading')}</AppText>
        )}
      </AppointmentPreparationSnapshotSurface>
    </NavigationRouteScrollView>
  );
}
const styles = StyleSheet.create({
  container: { padding: 24, gap: 16 },
  header: { gap: 8 },
  title: { fontSize: 26, fontWeight: '700', lineHeight: 34 },
  subtitle: { color: appColors.secondary, fontSize: 15, lineHeight: 22 },
});
