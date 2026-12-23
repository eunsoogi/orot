import '../src/agent/polyfills';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { AppRegistry, StyleSheet, View } from 'react-native';
import { name as appName } from '../app.json';
import { DietHomeRoute } from '../src/diet/DietHomeRoute';
import {
  DietRepositoryContext,
  DietSessionContext,
} from '../src/diet/dietSession';
import { AppButton } from '../src/layout/AppButton';
import { appColors } from '../src/layout/appColors';
import {
  createNavigationController,
  NavigationRouteAdapter,
} from '../src/navigation';
import { appContentLayoutOwner } from '../src/navigation/appContentLayoutPolicy';
import { NavigationRouteScrollView } from '../src/navigation/NavigationRouteScrollView';
import { createNavigationRootTabs } from '../src/navigation/rootTabs';
import {
  RecordingSelectionProvider,
  useRecordingSelection,
} from '../src/recording/RecordingSelectionContext';
import type { AppNavigationRoute } from '../src/routes/appNavigationRoute';
import { RecordingReviewRoute } from '../src/routes/RecordingReviewRoute';
import {
  createScriptedReview,
  createSyntheticDiet,
  syntheticRecording,
} from './pageActionPlacesFixture';
import { RotationGeometryRequest } from './RotationGeometryRequest';

type Settings = Readonly<Record<string, unknown>>;

/**
 * One scenario control floats over the page, so changing the state never moves the
 * content. The narrow container is a real 320pt wide lane with the bottom action row;
 * without it the page uses the chrome of the app.
 */
function Stage({
  narrow,
  title,
  onPress,
  children,
}: {
  narrow: boolean;
  title: string;
  onPress: () => void;
  children: ReactNode;
}) {
  return (
    <View style={styles.fill}>
      <View style={narrow ? styles.narrow : styles.fill}>{children}</View>
      <View pointerEvents="box-none" style={styles.control}>
        <AppButton
          size="compact"
          testID="page-action-places-control"
          title={title}
          onPress={onPress}
        />
      </View>
    </View>
  );
}

/** The route publishes no page action until a recording is chosen. */
function SelectedRecording({ children }: { children: ReactNode }) {
  const { selection, select } = useRecordingSelection();
  useEffect(() => select(syntheticRecording), [select]);
  return selection ? children : null;
}

function RecordingPlaces({
  narrow,
  startDelayMs,
}: {
  narrow: boolean;
  startDelayMs: number;
}) {
  const [review] = useState(() => createScriptedReview(startDelayMs));
  const [controller] = useState(() => {
    const next =
      createNavigationController<AppNavigationRoute>('saved-recordings');
    // Back belongs to the row and the rail of the real screen.
    next.push('recording-review');
    return next;
  });
  return (
    <Stage narrow={narrow} title="검토 준비" onPress={review.release}>
      <RecordingSelectionProvider>
        <NavigationRouteAdapter
          compactChrome={!narrow}
          contentLayoutOwner={appContentLayoutOwner}
          controller={controller}
        >
          {({ route, ownership }) =>
            route.name === 'recording-review' ? (
              <SelectedRecording>
                <RecordingReviewRoute
                  reviewService={review.service}
                  routeKey={route.key}
                  routeOwner={ownership}
                />
              </SelectedRecording>
            ) : null
          }
        </NavigationRouteAdapter>
      </RecordingSelectionProvider>
    </Stage>
  );
}

const dietTabs = createNavigationRootTabs('diet', () => {});

function DietPlaces() {
  const [{ repository, session }] = useState(createSyntheticDiet);
  const [controller] = useState(() =>
    createNavigationController<AppNavigationRoute>('root'),
  );
  // The real Undo leaves after a few seconds; here the test decides when.
  const toggleUndo = () =>
    session.update({
      pendingUndoMealId: session.getState().pendingUndoMealId
        ? null
        : 'synthetic-deleted-meal',
    });
  const openRepository = useMemo(() => () => repository, [repository]);
  return (
    <Stage narrow={false} title="되돌리기 전환" onPress={toggleUndo}>
      <DietRepositoryContext.Provider value={openRepository}>
        <DietSessionContext.Provider value={session}>
          <NavigationRouteAdapter
            compactChrome
            contentLayoutOwner={appContentLayoutOwner}
            controller={controller}
            rootTabs={dietTabs}
          >
            {actions => (
              <NavigationRouteScrollView>
                <DietHomeRoute actions={actions} />
              </NavigationRouteScrollView>
            )}
          </NavigationRouteAdapter>
        </DietSessionContext.Provider>
      </DietRepositoryContext.Provider>
    </Stage>
  );
}

/** Shows one page with synthetic data, so a UI test can measure its real action frames. */
export function PageActionPlacesProbe({ settings }: { settings: Settings }) {
  const page = settings.OROT_PAGE_ACTIONS;
  if (page !== 'diet' && page !== 'recording')
    throw new Error('Unsupported page action scenario');
  return (
    <>
      {page === 'diet' ? (
        <DietPlaces />
      ) : (
        <RecordingPlaces
          narrow={settings.OROT_PAGE_ACTIONS_LANE === 'narrow'}
          startDelayMs={Number(settings.OROT_PAGE_ACTIONS_START_DELAY_MS ?? 0)}
        />
      )}
      {/* Absent unless the Duo test asks UIKit for the size of the window. */}
      <RotationGeometryRequest
        session={settings.OROT_TEST_ROTATION_GEOMETRY_SESSION}
      />
    </>
  );
}

export function registerPageActionPlacesProbe(settings: Settings) {
  AppRegistry.registerComponent(appName, () => () => (
    <PageActionPlacesProbe settings={settings} />
  ));
}

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: appColors.background },
  narrow: { flex: 1, width: 320, alignSelf: 'center' },
  // Above the bottom row and beside the rail, which stay free for the actions.
  control: { position: 'absolute', bottom: 132, end: 96 },
});
