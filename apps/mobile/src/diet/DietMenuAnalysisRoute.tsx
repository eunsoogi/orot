import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, StyleSheet, View } from 'react-native';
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
import { useDietMenuAnalysisAccess } from './useDietMenuAnalysisAccess';
import { useDietMenuAnalysisPhotos } from './useDietMenuAnalysisPhotos';

/** Each saved meal is analyzed in bounded requests, after consent for this account and model.
 * Skip and Back cancel active requests; leaving the app or a lock only pauses them, and
 * the return goes on with the photos that have no answer yet. Saved menus stay.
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
  const { photoCount, reached, split, photoTotal, onPhotos, stopped } =
    useDietMenuAnalysisPhotos(repository, request, finished);
  const mounted = useRef(false);
  const controller = useRef<AbortController | null>(null);
  // A consent tap cut by an app switch or a lock never takes effect later.
  const decision = useRef<AbortController | null>(null);
  const { access, protection } = useDietMenuAnalysisAccess(() =>
    decision.current?.abort(),
  );
  const [declining, setDeclining] = useState(false);
  const deciding = useRef(false);
  const started = useRef(false);
  const ended = useRef(false);
  const leaving = useRef(false);
  // Navigation can refuse to go back; the screen then stays and `건너뛰기` tries again.
  const refused = useRef(false);
  const backRef = useRef(actions.onBack);
  backRef.current = actions.onBack;

  const goBack = useCallback(async () => {
    leaving.current = true;
    const left = await backRef.current().catch(() => false);
    refused.current = !left;
    leaving.current = left;
    return left;
  }, []);

  const finish = useCallback(
    (run: MealMenuRecognitionRun | null) => {
      if (!request || ended.current) return;
      ended.current = true;
      completeDietMenuAnalysis({
        request,
        run,
        photoTotal: photoTotal.current,
        session,
        // Only the screen that is still on top may go back; `<` may have closed it already.
        leave: () =>
          mounted.current && !leaving.current && !refused.current
            ? goBack()
            : Promise.resolve(false),
      }).catch(() => undefined);
    },
    [goBack, photoTotal, request, session],
  );

  // Seeing the question uses up its one time, whatever the answer is.
  const gate = request?.gate;
  useEffect(() => {
    if (gate?.status === 'consent_required' && gate.askAtRegistration)
      ports.earlierTextAsked().catch(() => undefined);
  }, [gate, ports]);

  const start = useCallback(() => {
    if (!request || started.current || session.getState().analysis !== request)
      return;
    started.current = true;
    const { signal } = (controller.current ??= new AbortController());
    if (request.mealIds.length === 0 || signal.aborted) return finish(null);
    ports
      .run({
        mealIds: request.mealIds,
        trigger: request.trigger,
        photoInput: request.gate.input,
        signal,
        access,
        onProgress: count => {
          if (mounted.current) setFinished(count);
        },
        onPhotos,
      })
      .then(finish, () => finish(null));
  }, [access, finish, onPhotos, ports, request, session]);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      controller.current?.abort();
      decision.current?.abort();
      // Closing settles this screen even when a cancelled provider resolves later.
      finish(stopped());
    };
  }, [finish, stopped]);

  useEffect(() => {
    if (phase === 'progress') start();
  }, [phase, start]);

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
    // An ended run goes back by itself, so a press counts only after a refusal.
    if (leaving.current || (ended.current && !refused.current)) return;
    controller.current?.abort();
    decision.current?.abort();
    if (request?.next === 'saved' && !ended.current) return finish(stopped());
    goBack().catch(() => undefined);
  };

  const agree = async () => {
    if (
      !request ||
      deciding.current ||
      leaving.current ||
      !access.open() ||
      session.getState().analysis !== request ||
      (protection && !protection.isForeground())
    )
      return;
    const tap = new AbortController();
    decision.current = tap;
    deciding.current = true;
    setAgreeing(true);
    setFailed(false);
    const available = !protection || (await protection.confirmAvailable());
    const current = () =>
      mounted.current &&
      !tap.signal.aborted &&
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
        onSkip={skip}
        photoCount={photoCount}
        reached={reached}
        split={split}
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
