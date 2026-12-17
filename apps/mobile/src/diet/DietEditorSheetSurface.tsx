import { DietEditorModalHeader } from './DietEditorModalHeader';
import { useState, type ReactNode } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import {
  SafeAreaProvider,
  SafeAreaView,
  useSafeAreaInsets,
} from 'react-native-safe-area-context';
import { appColors } from '../layout/appColors';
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
  readonly edgeScrollIndicators?: boolean;
  readonly editRail?: 'portion' | 'snapshot' | 'custom';
  readonly compactModalCommit?: boolean;
  readonly activeCommitId?: string;
  readonly children: ReactNode;
};

export function DietEditorSheetSurface(props: Props) {
  const geometry = useNavigationGeometry();
  const presenterDuo = hasNavigationDuoGeometry(geometry);
  const presenterPhone = navigationActionPlacement(geometry) === 'header';
  return (
    <SafeAreaProvider>
      {props.glassClose ? (
        <NavigationGeometryProvider>
          <DietEditorSheetStage
            {...props}
            presenterDuo={presenterDuo}
            presenterPhone={presenterPhone}
          />
        </NavigationGeometryProvider>
      ) : (
        <DietEditorSheetStage
          {...props}
          presenterDuo={presenterDuo}
          presenterPhone={presenterPhone}
        />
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
    editRail === 'custom' ? 3 : editRail ? 2 : undefined,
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
  // The modal owns its first hinge observation. Only an absent modal
  // snapshot may borrow the presenter's confirmed phone placement.
  const confirmedPhone =
    !presenterDuo &&
    !modalDuo &&
    (modalGeometry
      ? navigationActionPlacement(modalGeometry) === 'header'
      : presenterPhone);
  const compactHost =
    compactModalCommit && !rail && confirmedPhone && glassClose && !hideHeader;
  const legacyEscape = compactModalCommit && !rail && !confirmedPhone;
  const leftInset = Math.max(
    insets.left,
    rail?.side === 'left' ? rail.laneWidth : 0,
  );
  const rightInset = Math.max(
    insets.right,
    rail?.side === 'right' ? rail.laneWidth : 0,
  );
  const remaining = (frame?.width ?? 0) - leftInset - rightInset;
  const centeredGutter = Math.max(0, (remaining - maxWidth) / 2);
  const scrollInsets = edgeScrollIndicators
    ? {
        left: remaining > 0 ? leftInset + centeredGutter : 0,
        right: remaining > 0 ? rightInset + centeredGutter : 0,
        mirrorIndicator: remaining > 0 && rail?.side === 'left',
      }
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
        glassClose && !cancelDisabled ? onCancel : undefined
      }
    >
      <View
        style={styles.screen}
        testID={testID ? testID + '-stage' : undefined}
        onLayout={
          glassClose
            ? ({ nativeEvent: { layout } }) => {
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
            <View
              onLayout={({ nativeEvent }) =>
                setMeasuredWidth(nativeEvent.layout.width)
              }
              style={[styles.lane, { maxWidth }]}
            >
              {!hideHeader && (!rail || title || trailingAction) && (
                <DietEditorModalHeader
                  title={title}
                  stacked={stacked}
                  glassClose={glassClose && !legacyEscape}
                  compactSave={compactHost ? visibleActions[0] : undefined}
                  glassBack={glassBack}
                  rail={Boolean(rail)}
                  trailingAction={trailingAction}
                  onCancel={onCancel}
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
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, minWidth: 0 },
  side: { position: 'absolute', top: 0, bottom: 0, zIndex: 1 },
  left: { left: 0 },
  right: { right: 0 },
  surface: {
    flex: 1,
    backgroundColor: appColors.background,
  },
  lane: {
    alignSelf: 'center',
    flex: 1,
    width: '100%',
  },
});
