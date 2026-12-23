import type { ReactNode } from 'react';
import { type ColorValue, StyleSheet, View } from 'react-native';
import {
  SafeAreaView,
  useSafeAreaInsets,
} from 'react-native-safe-area-context';
import {
  MeasuredModalGeometry,
  useModalCompactActionLane,
} from './MeasuredModalRail';
import { appColors } from './appColors';
import { FloatingModalPageActions } from './FloatingModalActionHeader';
import {
  useModalCenteredScrollClearance,
  type ModalCenteredScrollMeasurement,
} from './ModalCenteredScrollClearance';
import {
  CenteredModalActionContent,
  useCenteredModalActionClearance,
} from './CenteredModalActionContent';
import type { NavigationGlassAction } from '../navigation/NavigationGlassSurface';
import { useRetainedMeasuredModalRail } from './useRetainedMeasuredModalRail';
import { useModalRailActions } from './useModalRailActions';
import { MeasuredModalActionSurface } from './MeasuredModalActionSurface';
import { ConfirmActionDock } from './ConfirmActionDock';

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

  const clearsScroll = useModalCenteredScrollClearance(
    centeredScroll,
    confirm ? 2 : 1,
  );
  // Use only the body's intrinsic center/side clearance; an unproven
  // compact sheet keeps its original direct dock, not a padded top strip.
  const useTopOverlay =
    !rail && top && (clearsScroll || (centeredContent && centered.fits));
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
  const activate = (id: string) => {
    if (id === cancel.id) onCancel();
    if (confirm && id === confirm.id && !confirmDisabled) onConfirm?.();
  };
  const placement = useModalRailActions(rail, actions, activate, windowTestID);
  // A rejected or unadmitted physical rail cannot lend a top slot. Reuse
  // the independently measured non-top dock without replacing the body.
  const recover =
    (rail || occupiedShort) && !placement.keepsRailAction(cancel.id);
  const recoverAction = (id: string) => {
    if (placement.isRailEscapeCurrent(id)) activate(id);
  };
  const dock = (
    <ConfirmActionDock
      key={JSON.stringify([cancel.id, confirm?.id])}
      rail={rail}
      placement={placement}
      dockTestID={dockTestID}
    />
  );
  return (
    <View
      accessibilityViewIsModal
      onAccessibilityEscape={() => {
        if (placement.canActivate()) onCancel();
      }}
      style={[
        styles.window,
        { backgroundColor: backgroundColor ?? appColors.background },
      ]}
      testID={windowTestID}
    >
      <SafeAreaView style={styles.body}>
        <MeasuredModalActionSurface
          railRecovery={
            recover
              ? {
                  actions,
                  onAction: recoverAction,
                  testID: windowTestID + '-bottom',
                }
              : undefined
          }
        >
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
                onLayout={centered.onContentLayout}
                testID={windowTestID + '-centered-content'}
              >
                {children}
              </CenteredModalActionContent>
            ) : (
              children
            )}
          </View>
        </MeasuredModalActionSurface>
        {!placement.detached && !rail && !useTopOverlay && !occupiedShort
          ? dock
          : null}
      </SafeAreaView>
      {useTopOverlay && !placement.detached ? (
        <FloatingModalPageActions
          actions={actions}
          onAction={placement.activate}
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
  rail: { position: 'absolute', top: 0, bottom: 0, zIndex: 1 },
  left: { left: 0 },
  right: { right: 0 },
});
