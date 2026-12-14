import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, StyleSheet, View } from 'react-native';
import { subscribeToAppStateChanges } from '../appEntry/appForeground';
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

/**
 * 메뉴 찾기 (SPEC 4, DESIGN_SPEC 2-4): the consent step when this account and model have not
 * agreed yet, then one request per saved meal with a progress ring. The meals are already
 * stored. "건너뛰기", `<`, the app lock and going to the background all stop the requests;
 * menus already filled stay. The end (saved alert, detail notice or Settings) runs once,
 * also when the screen was closed first.
 */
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
  const controller = useRef(new AbortController());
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
    if (!request || started.current) return;
    started.current = true;
    if (request.mealIds.length === 0 || controller.current.signal.aborted)
      return finish(null);
    ports
      .run({
        mealIds: request.mealIds,
        photoInput: request.gate.input,
        signal: controller.current.signal,
        onProgress: count => {
          if (mounted.current) setFinished(count);
        },
      })
      .then(finish, () => finish(null));
  }, [finish, ports, request]);

  useEffect(() => {
    mounted.current = true;
    const requests = controller.current;
    return () => {
      mounted.current = false;
      requests.abort();
      // Closing settles this screen even when a cancelled provider resolves later.
      finish(null);
    };
  }, [finish]);

  useEffect(() => {
    if (phase === 'progress') start();
  }, [phase, start]);

  useEffect(() => {
    // The app lock and the background stop the requests; nothing is resent on return.
    const subscription = subscribeToAppStateChanges(next => {
      if (next !== 'active') controller.current.abort();
    });
    return () => subscription.remove();
  }, []);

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
    controller.current.abort();
    if (request?.next === 'saved') return finish(null);
    leaving.current = true;
    actions.onBack().catch(() => undefined);
  };

  const agree = async () => {
    if (!request || deciding.current || leaving.current) return;
    deciding.current = true;
    setAgreeing(true);
    setFailed(false);
    const agreed = await ports.agree(request.gate.input).catch(() => false);
    if (!mounted.current) return;
    setAgreeing(false);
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
