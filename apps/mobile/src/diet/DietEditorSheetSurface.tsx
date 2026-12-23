import { DietEditorModalHeader } from './DietEditorModalHeader';
import { FloatingTopActionHost } from '../layout/FloatingTopActionHost';
import { useModalCompactActionLane } from '../layout/MeasuredModalRail';
import { useState, type ReactNode } from 'react';
import { useWindowDimensions, View } from 'react-native';
import {
  SafeAreaProvider,
  SafeAreaView,
  useSafeAreaInsets,
} from 'react-native-safe-area-context';
import {
  dietEditorSheetStyles as styles,
  dietEditorRailPadding,
  dietEditorScrollInsets,
} from './dietEditorSheetStyles';
import { usePreserveMeasuredModalPresenter } from '../layout/useRailPreservingModal';
import {
  hasNavigationDuoGeometry,
  navigationActionPlacement,
} from '../navigation/navigationDuoGeometry';
import {
  NavigationGeometryProvider,
  useNavigationGeometry,
} from '../navigation/NavigationGeometryProvider';
import { useDietFoodSearchRail } from './useDietFoodSearchRail';
import { DietEditorScrollInsetsContext } from './DietEditorEdgeScrollView';
import { DietFoodSearchClose } from './DietFoodSearchClose';
import { dietEditorTopActions } from './dietEditorTopActions';
import { useDietEditorDismissal } from './useDietEditorDismissal';
import {
  NavigationPrimaryActionContext,
  useNavigationPrimaryActionHost,
} from '../navigation/useNavigationPrimaryAction';

type Props = {
  readonly title?: string;
  readonly glassBack?: boolean;
  readonly onCancel: () => void;
  readonly cancelTestID: string;
  readonly cancelDisabled?: boolean;
  readonly hideHeader?: boolean;
  readonly maxWidth?: number;
  readonly testID?: string;
  readonly trailingAction?: ReactNode;
  readonly glassClose?: boolean;
  readonly preservingRail?: boolean;
  readonly edgeScrollIndicators?: boolean;
  readonly editRail?: 'portion' | 'snapshot' | 'custom';
  readonly compactModalCommit?: boolean;
  readonly activeCommitId?: string;
  readonly children: ReactNode;
};

export function DietEditorSheetSurface(props: Props) {
  const geometry = useNavigationGeometry();
  const presenterDuo = hasNavigationDuoGeometry(geometry);
  const preserve = usePreserveMeasuredModalPresenter(true);
  const presenterPhone = navigationActionPlacement(geometry) === 'header';
  const stage = (
    <DietEditorSheetStage
      {...props}
      presenterDuo={presenterDuo}
      preservingRail={props.preservingRail || preserve}
      presenterPhone={presenterPhone}
    />
  );
  return (
    <SafeAreaProvider>
      {props.glassClose ? (
        <NavigationGeometryProvider>{stage}</NavigationGeometryProvider>
      ) : (
        stage
      )}
    </SafeAreaProvider>
  );
}

function DietEditorSheetStage({
  title,
  onCancel,
  cancelTestID,
  cancelDisabled,
  hideHeader,
  maxWidth = 560,
  testID,
  trailingAction,
  glassClose = false,
  glassBack = false,
  edgeScrollIndicators = false,
  editRail,
  compactModalCommit,
  activeCommitId,
  presenterDuo,
  presenterPhone,
  preservingRail = false,
  children,
}: Props & { presenterDuo: boolean; presenterPhone: boolean }) {
  const modalGeometry = useNavigationGeometry();
  const modalDuo = hasNavigationDuoGeometry(modalGeometry);
  const lane = useModalCompactActionLane();
  const { width, fontScale } = useWindowDimensions();
  const [measuredWidth, setMeasuredWidth] = useState<number>();
  const [frame, setFrame] = useState<{ width: number; height: number }>();
  const insets = useSafeAreaInsets();
  const rail = useDietFoodSearchRail(
    frame,
    insets,
    glassClose && !hideHeader,
    activeCommitId ?? editRail,
  );
  const { compact, escape } = useDietEditorDismissal({
    glass: glassClose,
    hidden: hideHeader,
    rail,
    preserving: preservingRail,
    back: glassBack,
    close: onCancel,
    disabled: cancelDisabled,
    id: cancelTestID,
  });
  const { host, actions } = useNavigationPrimaryActionHost(
    'diet-food-editor-modal',
  );
  // The render can change route before the old host registration cleans up.
  const visibleActions = activeCommitId
    ? actions.filter(action => action.id === activeCommitId)
    : actions;
  const railActions = editRail && rail ? visibleActions : undefined;
  // Only an absent modal snapshot may borrow the presenter's phone placement.
  const confirmedPhone =
    !presenterDuo &&
    !modalDuo &&
    (modalGeometry
      ? navigationActionPlacement(modalGeometry) === 'header'
      : presenterPhone);
  // Without a side rail a measured Duo shows Save at the top like a phone.
  const measuredTop = lane.measured && lane.top && modalDuo;
  const compactHost =
    compactModalCommit && (confirmedPhone || measuredTop) && compact.show;
  const legacyEscape = compactModalCommit && !rail && !compactHost;
  const showHeader =
    !hideHeader && (!glassClose || legacyEscape || title || trailingAction);
  const topClose = !hideHeader && glassClose && compact.show && !legacyEscape;
  const top = dietEditorTopActions({
    id: cancelTestID,
    back: glassBack,
    disabled: Boolean(cancelDisabled),
    close: topClose,
    save: compactHost ? visibleActions[0] : undefined,
    compact,
  });
  const scrollInsets = edgeScrollIndicators
    ? dietEditorScrollInsets(frame?.width ?? 0, insets, maxWidth, rail)
    : undefined;

  const close = glassClose ? (
    <DietFoodSearchClose
      back={glassBack || Boolean(rail && editRail === 'portion')}
      railActions={railActions}
      close={onCancel}
      disabled={cancelDisabled}
      testID={cancelTestID}
      rail={rail}
    />
  ) : null;
  const laneWidth = Math.min(width, maxWidth, measuredWidth ?? width);
  const stacked = laneWidth < 380 || fontScale >= 1.5;
  return (
    <View
      style={styles.surface}
      testID={testID}
      accessibilityViewIsModal={glassClose}
      onAccessibilityEscape={
        glassClose ? escape.accessibilityEscape : undefined
      }
    >
      <View
        style={styles.screen}
        testID={testID ? testID + '-stage' : undefined}
        ref={escape.root}
        collapsable={false}
        onLayout={
          glassClose
            ? ({ nativeEvent: { layout } }) => {
                escape.invalidate();
                setFrame(previous =>
                  previous?.width === layout.width &&
                  previous.height === layout.height
                    ? previous
                    : { width: layout.width, height: layout.height },
                );
              }
            : undefined
        }
      >
        {escape.action}
        {rail && (
          <View
            style={[
              styles.side,
              rail.side === 'left' ? styles.left : styles.right,
            ]}
          >
            {close}
          </View>
        )}
        <FloatingTopActionHost {...top}>
          <SafeAreaView style={styles.screen}>
            <View style={[styles.screen, dietEditorRailPadding(rail, insets)]}>
              <View
                ref={escape.bindLane}
                collapsable={false}
                onLayout={({ nativeEvent }) => {
                  escape.invalidate();
                  setMeasuredWidth(nativeEvent.layout.width);
                }}
                style={[styles.lane, { maxWidth }]}
              >
                {showHeader && (
                  <DietEditorModalHeader
                    title={title}
                    stacked={stacked}
                    glassClose={glassClose && !legacyEscape}
                    glassBack={glassBack}
                    rail={Boolean(rail)}
                    trailingAction={trailingAction}
                    onCancel={compact.show ? compact.activate : onCancel}
                    cancelDisabled={cancelDisabled}
                    cancelTestID={cancelTestID}
                  />
                )}
                <DietEditorScrollInsetsContext.Provider value={scrollInsets}>
                  {editRail ? (
                    <NavigationPrimaryActionContext.Provider
                      value={rail || compactHost ? host : null}
                    >
                      {children}
                    </NavigationPrimaryActionContext.Provider>
                  ) : (
                    children
                  )}
                </DietEditorScrollInsetsContext.Provider>
              </View>
            </View>
          </SafeAreaView>
        </FloatingTopActionHost>
      </View>
    </View>
  );
}
