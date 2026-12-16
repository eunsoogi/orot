import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, StyleSheet, View } from 'react-native';
import { subscribeToAppStateChanges } from '../appEntry/appForeground';
import { createNativeProtectedDataWitness } from '../storage/nativeProtectedData';
import { t } from '../i18n';
import { AdaptiveColumns } from '../layout/AdaptiveColumns';
import { AppText as Text } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes } from '../layout/appTypography';
import { useNavigationLeaveStateRegistration } from '../navigation';
import { useNavigationContentInset } from '../navigation/useNavigationContentInset';
import { completeDietMenuAnalysis } from './dietMenuAnalysisCompletion';
import { useDietMenuAnalysis } from './dietMenuAnalysisPorts';
import { DietMenuAnalysisConsent } from './DietMenuAnalysisConsent';
import { DietMenuAnalysisProgress } from './DietMenuAnalysisProgress';
import type { DietRouteActions } from './dietRouteActions';
import { useDietRepository, useDietSession } from './dietSession';
import type { MealMenuRecognitionRun } from './mealMenuRecognition';

/** Each saved meal gets one request, after consent for this account and model.
 * Skip, Back, lock or leaving the app cancel active requests. Saved menus stay.
 * The completion action runs once, even if the screen closed first. */
export function DietMenuAnalysisRoute({
  actions,
}: {
  readonly actions: DietRouteActions;
}) {
  const [state, session] = useDietSession();
  const ports = useDietMenuAnalysis();
  const repository = useDietRepository();
  const inset = useNavigationContentInset();
  // The screen keeps its own copy; the session entry is cleared when the screen ends.
  const [request] = useState(state.analysis);
  const [phase, setPhase] = useState<'consent' | 'progress'>(
    request?.gate.status === 'ready' ? 'progress' : 'consent',
  );
  const [agreeing, setAgreeing] = useState(false);
  const [failed, setFailed] = useState(false);
  const [finished, setFinished] = useState(0);
  const [photoCounts, setPhotoCounts] = useState<readonly number[]>([]);
  const mounted = useRef(false);
  const controller = useRef<AbortController | null>(null);
  const [protection] = useState(createNativeProtectedDataWitness);
  const locked = useRef(false);
  const [declining, setDeclining] = useState(false);
  const deciding = useRef(false);
  const started = useRef(false);
  const ended = useRef(false);
  const leaving = useRef(false);
  const backRef = useRef(actions.onBack);
  backRef.current = actions.onBack;

  const finish = useCallback(
    (run: MealMenuRecognitionRun | null) => {
      if (!request || ended.current) return;
      ended.current = true;
      completeDietMenuAnalysis({
        request,
        run,
        session,
        // Only the screen that is still on top may go back; `<` may have closed it already.
        leave: () =>
          mounted.current && !leaving.current
            ? backRef.current()
            : Promise.resolve(false),
      }).catch(() => undefined);
    },
    [request, session],
  );

  const start = useCallback(() => {
    if (!request || started.current || session.getState().analysis !== request)
      return;
    started.current = true;
    const { signal } = (controller.current ??= new AbortController());
    if (request.mealIds.length === 0 || signal.aborted) return finish(null);
    ports
      .run({
        mealIds: request.mealIds,
        photoInput: request.gate.input,
        signal,
        onProgress: count => {
          if (mounted.current) setFinished(count);
        },
      })
      .then(finish, () => finish(null));
  }, [finish, ports, request, session]);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      controller.current?.abort();
      // Closing settles this screen even when a cancelled provider resolves later.
      finish(null);
    };
  }, [finish]);

  useEffect(() => {
    if (phase === 'progress') start();
  }, [phase, start]);

  useEffect(() => {
    // A cancelled request never owns the next consent tap.
    const cancel = () => controller.current?.abort();
    const stop = protection?.subscribeToLoss(
      () => {
        locked.current = true;
        cancel();
      },
      () => {
        locked.current = false;
      },
    );
    const subscription = subscribeToAppStateChanges(next => {
      if (next !== 'active') cancel();
    });
    return () => {
      subscription.remove();
      stop?.();
    };
  }, [protection]);

  useEffect(() => {
    if (!request || request.mealIds.length === 0) return;
    let current = true;
    Promise.all(request.mealIds.map(id => repository.readMeal(id)))
      .then(meals => {
        if (current)
          setPhotoCounts(meals.map(meal => meal?.photos.length ?? 0));
      })
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, [repository, request]);

  useNavigationLeaveStateRegistration({
    canLeave: !agreeing,
    hasUnsavedChanges: false,
    isRecording: false,
    hasOngoingOperation: agreeing,
    revision: Number(agreeing),
    inputRevision: 0,
  });

  // Keep the batch screen until the saved alert is acknowledged.
  const skip = () => {
    if (leaving.current || ended.current) return;
    controller.current?.abort();
    if (request?.next === 'saved') return finish(null);
    leaving.current = true;
    actions.onBack().catch(() => undefined);
  };

  const agree = async () => {
    if (
      !request ||
      deciding.current ||
      leaving.current ||
      locked.current ||
      session.getState().analysis !== request ||
      (protection && !protection.isForeground())
    )
      return;
    const decision = new AbortController();
    controller.current = decision;
    deciding.current = true;
    setAgreeing(true);
    setFailed(false);
    const available = !protection || (await protection.confirmAvailable());
    const current = () =>
      mounted.current &&
      !decision.signal.aborted &&
      session.getState().analysis === request;
    const agreed =
      available &&
      current() &&
      (await ports.agree(request.gate.input, current).catch(() => false));
    if (!mounted.current) return;
    setAgreeing(false);
    if (!current()) {
      deciding.current = false;
      return;
    }
    if (agreed) setPhase('progress');
    else {
      deciding.current = false;
      setFailed(true);
    }
  };

  const declineAndLeave = () => {
    if (deciding.current || leaving.current) return;
    deciding.current = true;
    setDeclining(true);
    ports
      .decline()
      .catch(() => {
        if (mounted.current) Alert.alert(t('settings.dietMenuAuto.offFailed'));
      })
      .then(() => {
        if (!mounted.current) return;
        skip();
      });
  };

  const total = request?.mealIds.length ?? 0;
  let body;
  if (!request)
    body = <Text style={styles.missing}>{t('diet.detail.missing')}</Text>;
  else if (phase === 'consent')
    body = (
      <DietMenuAnalysisConsent
        agreeing={agreeing || declining}
        failed={failed}
        input={request.gate.input}
        onAgree={() => {
          agree().catch(() => undefined);
        }}
        onSkip={declineAndLeave}
      />
    );
  else
    body = (
      <DietMenuAnalysisProgress
        finished={finished}
        input={request.gate.input}
        onSkip={skip}
        photoCount={photoCounts[Math.min(finished, total - 1)] ?? null}
        total={total}
      />
    );
  return (
    <View style={[styles.screen, inset]} testID="diet-analysis-screen">
      <AdaptiveColumns
        testID="diet-analysis-columns-frame"
        primary={<View style={styles.lane}>{body}</View>}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: appColors.background },
  lane: { flex: 1, paddingHorizontal: appSpacing.xxl },
  missing: { color: appColors.secondary, fontSize: appFontSizes.body },
});
