import {
  DietEditorModalHeader,
  dietCompactEditorActions,
} from './DietEditorModalHeader';
import { MeasuredModalActionSurface } from '../layout/MeasuredModalActionSurface';
import { useState } from 'react';
import type { DietEditorSheetProps as Props } from './dietEditorSheetProps';
import { useWindowDimensions, View } from 'react-native';
import {
  SafeAreaProvider,
  SafeAreaView,
  useSafeAreaInsets,
} from 'react-native-safe-area-context';
import {
  dietEditorSheetStyles as styles,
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
import { useDietFoodSearchClose } from './DietFoodSearchClose';
import { ModalGlassCloseSurface } from '../layout/ModalGlassCloseAction';
import { useDietEditorDismissal } from './useDietEditorDismissal';
import {
  NavigationPrimaryActionContext,
  useNavigationPrimaryActionHost,
} from '../navigation/useNavigationPrimaryAction';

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
  const { host, actions } = useNavigationPrimaryActionHost(
    'diet-food-editor-modal',
  );
  // The render can change route before the old host registration cleans up.
  const visibleActions = activeCommitId
    ? actions.filter(action => action.id === activeCommitId)
    : actions;
  const railActions = editRail && rail ? visibleActions : undefined;
  const railControl = useDietFoodSearchClose({
    back: glassBack || Boolean(rail && editRail === 'portion'),
    railActions,
    close: onCancel,
    disabled: cancelDisabled,
    testID: cancelTestID,
    rail,
  });
  const { compact, escape } = useDietEditorDismissal({
    glass: glassClose,
    hidden: hideHeader,
    rail,
    railCloseAvailable: railControl.hasDirectRailClose,
    isRailEscapeCurrent: railControl.isRailEscapeCurrent,
    preserving: preservingRail,
    back: glassBack,
    close: onCancel,
    disabled: cancelDisabled,
    id: cancelTestID,
  });
  // The modal owns its first hinge observation. Only an absent modal
  // snapshot may borrow the presenter's confirmed phone placement.
  const confirmedPhone =
    !presenterDuo &&
    !modalDuo &&
    (modalGeometry
      ? navigationActionPlacement(modalGeometry) === 'header'
      : presenterPhone);
  const compactHost = compactModalCommit && confirmedPhone && compact.show;
  const legacyEscape = compactModalCommit && !rail && !compactHost;
  const showHeader =
    !hideHeader && (!glassClose || legacyEscape || title || trailingAction);
  const scrollInsets = edgeScrollIndicators
    ? dietEditorScrollInsets(frame?.width ?? 0, insets, maxWidth, rail)
    : undefined;

  const close = glassClose ? (
    <ModalGlassCloseSurface control={railControl} />
  ) : null;
  const laneWidth = Math.min(width, maxWidth, measuredWidth ?? width);
  const stacked = laneWidth < 380 || fontScale >= 1.5;
  return (
    <View
      style={styles.surface}
      testID={testID}
      accessibilityViewIsModal={glassClose}
      onAccessibilityEscape={
        glassClose ? railControl.activateAccessibilityEscape : undefined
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
        <SafeAreaView style={styles.screen}>
          <View
            style={[
              styles.screen,
              rail?.side === 'left' && {
                paddingLeft: Math.max(0, rail.laneWidth - insets.left),
              },
              rail?.side === 'right' && {
                paddingRight: Math.max(0, rail.laneWidth - insets.right),
              },
            ]}
          >
            <MeasuredModalActionSurface
              contentRef={escape.bindLane}
              onContentLayout={({ nativeEvent }) => {
                escape.invalidate();
                setMeasuredWidth(nativeEvent.layout.width);
              }}
              contentStyle={[styles.lane, { maxWidth }]}
              close={
                glassClose && !hideHeader && compact.show && !legacyEscape
                  ? dietCompactEditorActions({
                      glassBack,
                      onCancel: compact.activate,
                      cancelDisabled,
                      cancelTestID,
                      compactSave: compactHost ? visibleActions[0] : undefined,
                      canActivateCompact: compact.canActivate,
                    })
                  : undefined
              }
              headingStyle={styles.screenHeading}
              heading={
                showHeader ? (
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
                ) : undefined
              }
            >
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
            </MeasuredModalActionSurface>
          </View>
        </SafeAreaView>
      </View>
    </View>
  );
}
