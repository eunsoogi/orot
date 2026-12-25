import { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { t } from '../i18n';
import { AdaptiveColumns } from '../layout/AdaptiveColumns';
import { AppText as Text } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes } from '../layout/appTypography';
import { useNavigationContentInset } from '../navigation/useNavigationContentInset';
import { completeDietMenuAnalysis } from './dietMenuAnalysisCompletion';
import { useDietMenuAnalysis } from './dietMenuAnalysisPorts';
import { DietMenuAnalysisProgress } from './DietMenuAnalysisProgress';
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
  const { photoCount, reached, split, photoTotal, onPhotos, stopped } =
    useDietMenuAnalysisPhotos(repository, request, finished);
  const mounted = useRef(false);
  const controller = useRef<AbortController | null>(null);
  const access = useDietMenuAnalysisAccess();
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
      // Closing settles this screen even when a cancelled provider resolves later.
      finish(stopped());
    };
  }, [finish, stopped]);

  useEffect(() => start(), [start]);

  // Keep the batch screen until the saved alert is acknowledged.
  const skip = () => {
    // An ended run goes back by itself, so a press counts only after a refusal.
    if (leaving.current || (ended.current && !refused.current)) return;
    controller.current?.abort();
    if (request?.next === 'saved' && !ended.current) return finish(stopped());
    goBack().catch(() => undefined);
  };

  const total = request?.mealIds.length ?? 0;
  const body = request ? (
    <DietMenuAnalysisProgress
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
