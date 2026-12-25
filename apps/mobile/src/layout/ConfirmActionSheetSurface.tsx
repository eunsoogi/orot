import type { ReactNode } from 'react';
import {
  type ColorValue,
  StyleSheet,
  useColorScheme,
  View,
} from 'react-native';
import {
  SafeAreaView,
  useSafeAreaInsets,
} from 'react-native-safe-area-context';
import {
  MeasuredModalGeometry,
  useModalCompactActionLane,
} from './MeasuredModalRail';
import { appColors } from './appColors';
import { TopActionContentFree } from './useTopActionContentTop';
import {
  FloatingTopActionHost,
  topCloseAction,
  useTopActionClearance,
} from './FloatingTopActionHost';
import { appSpacing } from './appSpacing';
import {
  useModalCenteredScrollClearance,
  type ModalCenteredScrollMeasurement,
} from './ModalCenteredScrollClearance';
import {
  CenteredModalActionContent,
  useCenteredModalActionClearance,
} from './CenteredModalActionContent';
import { NavigationActionButton } from '../navigation/NavigationActionButton';
import {
  NavigationGlassSurface,
  type NavigationGlassAction,
} from '../navigation/NavigationGlassSurface';
import { NAVIGATION_CONTEXTUAL_RAIL_STACK_SPACING } from '../navigation/navigationRootLayout';
import { modalGlassRailProps } from './usePhotoViewerRail';
import { useRetainedMeasuredModalRail } from './useRetainedMeasuredModalRail';
import { useModalRailActions } from './useModalRailActions';

export type ConfirmActionSheetAction = {
  readonly id: `page:${string}`;
  readonly label: string;
  readonly testID: string;
};

export type ConfirmActionSheetConfirmation =
  | {
      readonly confirm: ConfirmActionSheetAction;
      readonly confirmDisabled: boolean;
      readonly onConfirm: () => void;
    }
  | {
      readonly confirm?: never;
      readonly confirmDisabled?: never;
      readonly onConfirm?: never;
    };

type Props = {
  readonly children: ReactNode;
  readonly backgroundColor?: ColorValue;
  readonly centeredContent?: boolean;
  readonly centeredScroll?: ModalCenteredScrollMeasurement;
  readonly cancel: ConfirmActionSheetAction;
  readonly onCancel: () => void;
  readonly dockTestID: string;
  readonly windowTestID: string;
} & ConfirmActionSheetConfirmation;

/** Titleless sheets share one measured side rail or the shared top buttons. */
export function ConfirmActionSheetSurface(props: Props) {
  return (
    <MeasuredModalGeometry>
      <ConfirmActionSheetBody {...props} />
    </MeasuredModalGeometry>
  );
}

function ConfirmActionSheetBody({
  children,
  backgroundColor,
  centeredContent = false,
  centeredScroll,
  cancel,
  confirm,
  confirmDisabled,
  onCancel,
  onConfirm,
  dockTestID,
  windowTestID,
}: Props) {
  const insets = useSafeAreaInsets();
  const { top, occupiedShort } = useModalCompactActionLane();
  // Page sheets can own the native axis when their measured viewport includes it.
  const rail = useRetainedMeasuredModalRail(insets, true);
  const centered = useCenteredModalActionClearance();
  const useTopOverlay = !rail && top;
  const clearsScroll = useModalCenteredScrollClearance(
    centeredScroll,
    confirm ? 2 : 1,
  );
  const clearance = useTopActionClearance();
  // Scrolled content starts below the buttons on its own; a centred wheel only
  // moves when it would otherwise be under them.
  const contentTop =
    useTopOverlay && centeredContent && !centered.fits ? clearance : undefined;
  const isDark = useColorScheme() === 'dark';
  const actions: NavigationGlassAction[] = [
    {
      ...topCloseAction(cancel.id, cancel.testID, cancel.label),
      railAnchor: 'top',
    },
  ];
  if (confirm) {
    actions.push({
      id: confirm.id,
      label: confirm.label,
      accessibilityLabel: confirm.label,
      systemImageName: 'checkmark',
      primary: true,
      disabled: confirmDisabled,
      railAnchor: 'top',
      testID: confirm.testID,
    });
  }
  const activate = (id: string) => {
    if (id === cancel.id) onCancel();
    if (confirm && id === confirm.id && !confirmDisabled) onConfirm?.();
  };
  const placement = useModalRailActions(rail, actions, activate, windowTestID);
  const dock = (
    <NavigationGlassSurface
      key={JSON.stringify([cancel.id, confirm?.id])}
      clearChrome={Boolean(rail)}
      actions={placement.actions}
      isPageDock
      {...modalGlassRailProps(rail)}
      onAction={({ nativeEvent }) => placement.activate(nativeEvent.id)}
      style={rail && [styles.railSurface, { width: rail.controlWidth }]}
      testID={dockTestID}
    >
      <View
        style={
          rail
            ? [
                styles.fallbackRail,
                {
                  paddingTop: rail.top,
                  ...(rail.side === 'left'
                    ? { paddingLeft: rail.edge }
                    : { paddingRight: rail.edge }),
                },
              ]
            : styles.fallbackDock
        }
      >
        {placement.actions.map(action => (
          <NavigationActionButton
            key={action.id}
            accessibilityLabel={action.accessibilityLabel}
            disabled={Boolean(action.disabled)}
            isDarkAppearance={isDark}
            onPress={() => placement.activate(action.id)}
            primary={action.primary}
            clearChrome={Boolean(rail)}
            circular={!rail}
            rail={Boolean(rail)}
            symbol={action.systemImageName}
            testID={action.testID}
          />
        ))}
      </View>
    </NavigationGlassSurface>
  );
  return (
    <View
      accessibilityViewIsModal
      onAccessibilityEscape={onCancel}
      style={[
        styles.window,
        { backgroundColor: backgroundColor ?? appColors.background },
      ]}
      testID={windowTestID}
    >
      <FloatingTopActionHost
        actions={useTopOverlay ? actions : []}
        onAction={activate}
        testID={dockTestID + '-top-lane'}
      >
        <SafeAreaView style={styles.body}>
          <View
            style={[
              styles.body,
              rail?.side === 'left' && {
                paddingLeft: Math.max(0, rail.laneWidth - insets.left),
              },
              rail?.side === 'right' && {
                paddingRight: Math.max(0, rail.laneWidth - insets.right),
              },
            ]}
            onLayout={centeredContent ? centered.onBodyLayout : undefined}
            testID={windowTestID + '-body'}
          >
            {centeredContent ? (
              <CenteredModalActionContent
                contentTop={contentTop}
                onLayout={centered.onContentLayout}
                testID={windowTestID + '-centered-content'}
              >
                {children}
              </CenteredModalActionContent>
            ) : (
              <TopActionContentFree.Provider value={clearsScroll}>
                {children}
              </TopActionContentFree.Provider>
            )}
          </View>
          {!rail && !top && !occupiedShort ? dock : null}
        </SafeAreaView>
      </FloatingTopActionHost>
      {rail ? (
        <View
          style={[
            styles.rail,
            rail.side === 'left' ? styles.left : styles.right,
          ]}
        >
          {dock}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  window: { flex: 1 },
  body: { flex: 1, minWidth: 0 },
  rail: { position: 'absolute', top: 0, bottom: 0, zIndex: 1 },
  left: { left: 0 },
  right: { right: 0 },
  railSurface: { height: '100%', padding: 0 },
  fallbackRail: { gap: NAVIGATION_CONTEXTUAL_RAIL_STACK_SPACING },
  fallbackDock: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: appSpacing.md,
  },
});
