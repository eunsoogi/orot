import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, StyleSheet, View } from 'react-native';
import { t } from '../i18n';
import { AdaptiveColumns } from '../layout/AdaptiveColumns';
import { AppText as Text } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes } from '../layout/appTypography';
import { useNavigationLeaveStateRegistration } from '../navigation';
import { useNavigationContentInset } from '../navigation/useNavigationContentInset';
import {
  completeDietMenuAnalysis,
  dietMenuAnalysisCompletionNotice,
  mealsSavedSummary,
} from './dietMenuAnalysisCompletion';
import { useDietMenuAnalysis } from './dietMenuAnalysisPorts';
import {
  DietMenuAnalysisProgress,
  type DietMenuAnalysisCompletionNotice,
} from './DietMenuAnalysisProgress';
import type { DietRouteActions } from './dietRouteActions';
import { useDietRepository, useDietSession } from './dietSession';
import type { MealMenuRecognitionRun } from './mealMenuRecognition';
import { useDietMenuAnalysisAccess } from './useDietMenuAnalysisAccess';
import { useDietMenuAnalysisPhotos } from './useDietMenuAnalysisPhotos';

/** Each saved meal is analyzed in bounded requests; the opener already checked the consent.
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
  const [finished, setFinished] = useState(0);
  const [completion, setCompletion] =
    useState<DietMenuAnalysisCompletionNotice | null>(null);
  const { photoCount, reached, split, photoTotal, onPhotos, stopped } =
    useDietMenuAnalysisPhotos(repository, request, finished);
  const mounted = useRef(false);
  const controller = useRef<AbortController | null>(null);
  const lifecycle = useRef<AbortController | null>(null);
  const access = useDietMenuAnalysisAccess();
  const started = useRef(false);
  const ended = useRef(false);
  const leaving = useRef(false);
  const left = useRef(false);
  const homeNoticeDelivered = useRef(false);
  // Navigation can refuse to go back; automatic leave then stops while manual exit retries.
  const refused = useRef(false);
  // True once the person may exit directly from the settled screen (natural completion,
  // alert presentation error, navigation refusal, or a superseded mounted screen).
  const recoverable = useRef(false);
  const backRef = useRef(actions.onBack);
  backRef.current = actions.onBack;

  // Meals are already saved before this screen opens, so `<`, swipe-back and automatic
  // return are always permitted under NavigationRouteAdapter.
  useNavigationLeaveStateRegistration({
    canLeave: true,
    hasUnsavedChanges: false,
    isRecording: false,
    hasOngoingOperation: false,
    revision: 0,
    inputRevision: 0,
  });

  const deliverHomeNotice = useCallback(() => {
    if (
      !request ||
      request.next !== 'saved' ||
      !request.homeNotice ||
      homeNoticeDelivered.current
    )
      return;
    homeNoticeDelivered.current = true;
    session.update({ homeNotice: request.homeNotice });
  }, [request, session]);

  const goBack = useCallback(
    async ({
      recordHomeNotice = false,
    }: { readonly recordHomeNotice?: boolean } = {}) => {
      if (leaving.current || left.current) return false;
      leaving.current = true;
      const didLeave = await backRef.current().catch(() => false);
      leaving.current = false;
      if (didLeave) {
        left.current = true;
        refused.current = false;
        if (recordHomeNotice) deliverHomeNotice();
        return true;
      }
      refused.current = true;
      recoverable.current = true;
      return false;
    },
    [deliverHomeNotice],
  );

  const finish = useCallback(
    (
      run: MealMenuRecognitionRun | null,
      options?: { readonly bySkip?: boolean },
    ) => {
      if (!request || ended.current) return;
      ended.current = true;
      const summary =
        request.next === 'saved'
          ? mealsSavedSummary(run, request.mealIds.length, photoTotal.current)
          : undefined;
      const showRecovery = (focusKey: string) => {
        recoverable.current = true;
        if (!mounted.current || left.current) return;
        setCompletion(
          dietMenuAnalysisCompletionNotice({ request, summary, focusKey }),
        );
      };
      if (request.next === 'saved' && mounted.current) {
        // Natural completion exposes an immediate recovery exit; an explicit skip keeps the
        // button disabled while awaiting alert confirmation until failure or refusal.
        const directExit = !options?.bySkip;
        if (directExit) recoverable.current = true;
        setCompletion(
          dietMenuAnalysisCompletionNotice({
            request,
            summary,
            actionDisabled: !directExit,
            focusKey: directExit ? 'settled' : undefined,
          }),
        );
      }
      const needsForegroundWait =
        AppState.currentState !== 'active' || !access.open();
      const waitUntilActive = () =>
        AppState.currentState === 'active' && access.open()
          ? Promise.resolve(true)
          : access.ready((lifecycle.current ??= new AbortController()).signal);

      completeDietMenuAnalysis({
        request,
        run,
        photoTotal: photoTotal.current,
        session,
        waitUntilActive: needsForegroundWait ? waitUntilActive : undefined,
        // Unmounted without manual exit means `<`/swipe already left, so preserve homeNotice.
        leave: () => {
          if (left.current || leaving.current || refused.current)
            return Promise.resolve(false);
          return mounted.current ? goBack() : Promise.resolve(true);
        },
      })
        .then(outcome => {
          if (outcome === 'completed' || left.current) {
            if (request.next === 'saved') homeNoticeDelivered.current = true;
            return;
          }
          showRecovery(outcome);
        })
        .catch(() => showRecovery('error'));
    },
    [access, goBack, photoTotal, request, session],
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
      lifecycle.current?.abort();
      // Closing settles this screen even when a cancelled provider resolves later.
      finish(stopped());
    };
  }, [finish, stopped]);

  useEffect(() => start(), [start]);

  // Keep the batch screen until the saved alert is acknowledged, or exit directly on recovery.
  const skip = () => {
    if (leaving.current || left.current) return;
    if (ended.current) {
      if (!recoverable.current) return;
      goBack({ recordHomeNotice: request?.next === 'saved' }).catch(
        () => undefined,
      );
      return;
    }
    controller.current?.abort();
    if (request?.next === 'saved') return finish(stopped(), { bySkip: true });
    goBack().catch(() => undefined);
  };

  const total = request?.mealIds.length ?? 0;
  const body = request ? (
    <DietMenuAnalysisProgress
      completion={completion}
      finished={finished}
      onSkip={skip}
      photoCount={photoCount}
      reached={reached}
      split={split}
      total={total}
    />
  ) : (
    <Text style={styles.missing}>{t('diet.detail.missing')}</Text>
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
