import type { ReactNode } from 'react';
import { StyleSheet, useColorScheme, View } from 'react-native';
import {
  SafeAreaView,
  useSafeAreaInsets,
} from 'react-native-safe-area-context';
import { MeasuredModalGeometry } from '../layout/MeasuredModalRail';
import { appColors } from '../layout/appColors';
import { appSpacing } from '../layout/appSpacing';
import { NavigationActionButton } from '../navigation/NavigationActionButton';
import {
  NavigationGlassSurface,
  type NavigationGlassAction,
} from '../navigation/NavigationGlassSurface';
import {
  fitsNavigationRailSegment,
  NAVIGATION_CONTEXTUAL_RAIL_CONTROL_HEIGHT,
  NAVIGATION_CONTEXTUAL_RAIL_STACK_SPACING,
} from '../navigation/navigationRootLayout';
import { usePhotoViewerRail } from '../layout/usePhotoViewerRail';

export type DietConfirmSheetAction = {
  readonly id: `page:${string}`;
  readonly label: string;
  readonly testID: string;
};

type Props = {
  readonly children: ReactNode;
  readonly cancel: DietConfirmSheetAction;
  readonly confirm: DietConfirmSheetAction;
  readonly confirmDisabled: boolean;
  readonly onCancel: () => void;
  readonly onConfirm: () => void;
  readonly dockTestID: string;
  readonly windowTestID: string;
};

/** Titleless Diet editors share one measured physical rail or compact dock. */
export function DietConfirmSheetSurface(props: Props) {
  return (
    <MeasuredModalGeometry>
      <DietConfirmSheetBody {...props} />
    </MeasuredModalGeometry>
  );
}

function DietConfirmSheetBody({
  children,
  cancel,
  confirm,
  confirmDisabled,
  onCancel,
  onConfirm,
  dockTestID,
  windowTestID,
}: Props) {
  const insets = useSafeAreaInsets();
  const measured = usePhotoViewerRail(insets);
  const rail =
    measured &&
    fitsNavigationRailSegment(
      measured.height,
      measured.top,
      measured.bottom,
      2 * NAVIGATION_CONTEXTUAL_RAIL_CONTROL_HEIGHT +
        NAVIGATION_CONTEXTUAL_RAIL_STACK_SPACING,
    )
      ? measured
      : undefined;
  const isDark = useColorScheme() === 'dark';
  const actions: readonly NavigationGlassAction[] = [
    {
      id: cancel.id,
      label: cancel.label,
      accessibilityLabel: cancel.label,
      systemImageName: 'xmark',
      railAnchor: 'top',
      testID: cancel.testID,
    },
    {
      id: confirm.id,
      label: confirm.label,
      accessibilityLabel: confirm.label,
      systemImageName: 'checkmark',
      primary: true,
      disabled: confirmDisabled,
      railAnchor: 'top',
      testID: confirm.testID,
    },
  ];
  const activate = (id: string) => {
    if (id === cancel.id) onCancel();
    if (id === confirm.id && !confirmDisabled) onConfirm();
  };
  const dock = (
    <NavigationGlassSurface
      actions={actions}
      isPageDock
      layoutMode={rail?.side ?? 'bottom'}
      onAction={({ nativeEvent }) => activate(nativeEvent.id)}
      railTopInset={rail?.top}
      railBottomInset={rail?.bottom}
      railRightInset={rail?.edge}
      railAvailableHeight={rail?.height}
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
        {actions.map(action => (
          <NavigationActionButton
            key={action.id}
            accessibilityLabel={action.accessibilityLabel}
            disabled={Boolean(action.disabled)}
            isDarkAppearance={isDark}
            onPress={() => activate(action.id)}
            primary={action.primary}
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
      style={styles.window}
      testID={windowTestID}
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
        >
          {children}
        </View>
        {!rail ? dock : null}
      </SafeAreaView>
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
  window: { flex: 1, backgroundColor: appColors.background },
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
