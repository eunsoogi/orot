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
  canFitModalRailActions,
  MeasuredModalGeometry,
  useModalCompactActionLane,
} from './MeasuredModalRail';
import { appColors } from './appColors';
import {
  FloatingModalPageActions,
  floatingModalActionTarget,
} from './FloatingModalActionHeader';
import { appSpacing } from './appSpacing';
import { NavigationActionButton } from '../navigation/NavigationActionButton';
import {
  NavigationGlassSurface,
  type NavigationGlassAction,
} from '../navigation/NavigationGlassSurface';
import { NAVIGATION_CONTEXTUAL_RAIL_STACK_SPACING } from '../navigation/navigationRootLayout';
import { modalGlassRailProps } from './usePhotoViewerRail';
import { useRetainedMeasuredModalRail } from './useRetainedMeasuredModalRail';

export type ConfirmActionSheetAction = {
  readonly id: `page:${string}`;
  readonly label: string;
  readonly testID: string;
};

type Props = {
  readonly children: ReactNode;
  readonly backgroundColor?: ColorValue;
  readonly cancel: ConfirmActionSheetAction;
  readonly onCancel: () => void;
  readonly dockTestID: string;
  readonly windowTestID: string;
} & (
  | {
      readonly confirm: ConfirmActionSheetAction;
      readonly confirmDisabled: boolean;
      readonly onConfirm: () => void;
    }
  | {
      readonly confirm?: never;
      readonly confirmDisabled?: never;
      readonly onConfirm?: never;
    }
);

/** Titleless sheets share one measured side rail or a separate top action lane. */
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
  cancel,
  confirm,
  confirmDisabled,
  onCancel,
  onConfirm,
  dockTestID,
  windowTestID,
}: Props) {
  const insets = useSafeAreaInsets();
  const compactTop = useModalCompactActionLane().top;
  // Page sheets can own the native axis when their measured viewport includes it.
  const measured = useRetainedMeasuredModalRail(insets, true);
  const rail =
    measured && canFitModalRailActions(measured, confirm ? 2 : 1)
      ? measured
      : undefined;
  const isDark = useColorScheme() === 'dark';
  const actions: NavigationGlassAction[] = [
    {
      id: cancel.id,
      label: cancel.label,
      accessibilityLabel: cancel.label,
      systemImageName: 'xmark',
      railAnchor: 'top',
      testID: cancel.testID,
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
  const inert = rail?.authority?.startsWith('inert:') === true;
  const activate = (id: string) => {
    if (inert) return;
    if (id === cancel.id) onCancel();
    if (confirm && id === confirm.id && !confirmDisabled) onConfirm?.();
  };
  const dock = (
    <NavigationGlassSurface
      clearChrome={Boolean(rail)}
      actions={
        inert ? actions.map(action => ({ ...action, disabled: true })) : actions
      }
      isPageDock
      {...modalGlassRailProps(rail)}
      dispatchRailAuthority={rail?.authority}
      onAction={({ nativeEvent }) => activate(nativeEvent.id)}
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
            disabled={inert || Boolean(action.disabled)}
            isDarkAppearance={isDark}
            onPress={() => activate(action.id)}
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
      <SafeAreaView style={styles.body}>
        <View
          style={[
            styles.body,
            !rail && compactTop && styles.protectedBody,
            rail?.side === 'left' && {
              paddingLeft: Math.max(0, rail.laneWidth - insets.left),
            },
            rail?.side === 'right' && {
              paddingRight: Math.max(0, rail.laneWidth - insets.right),
            },
          ]}
          testID={windowTestID + '-body'}
        >
          {children}
        </View>
        {!rail && !compactTop ? dock : null}
      </SafeAreaView>
      {!rail && compactTop ? (
        <FloatingModalPageActions
          actions={
            inert
              ? actions.map(action => ({ ...action, disabled: true }))
              : actions
          }
          onAction={activate}
          insets={insets}
          testID={dockTestID + '-top-lane'}
        />
      ) : null}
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
  protectedBody: { paddingTop: floatingModalActionTarget, overflow: 'hidden' },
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
