import { ConfirmActionDock } from './ConfirmActionDock';
import type { ReactNode } from 'react';
import { ModalShortRailCloseEscape } from './ModalShortRailCloseEscape';
import { useMeasuredModalInlineCloseContent } from './useMeasuredModalShortCloseContent';
import { type ColorValue, StyleSheet, View } from 'react-native';
import {
  MeasuredSurfaceContent,
  useMeasuredSurfaceInsets,
} from '../navigation/MeasuredNavigationSurface';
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
  const insets = useMeasuredSurfaceInsets();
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
  const cancelAction: NavigationGlassAction = {
    ...topCloseAction(cancel.id, cancel.testID, cancel.label),
    railAnchor: 'top',
  };
  const actions: NavigationGlassAction[] = [cancelAction];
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
  const recover = Boolean(
    (rail || occupiedShort) && !placement.keepsRailAction(cancel.id),
  );
  const body = useMeasuredModalInlineCloseContent(recover, windowTestID);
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
      ref={body.root}
      onLayout={recover ? body.invalidate : undefined}
      onAccessibilityEscape={() => {
        if (placement.canActivate()) onCancel();
      }}
      style={[
        styles.window,
        { backgroundColor: backgroundColor ?? appColors.background },
      ]}
      testID={windowTestID}
    >
      <FloatingTopActionHost
        actions={useTopOverlay ? actions : []}
        onAction={id => {
          if (placement.canActivate()) activate(id);
        }}
        testID={dockTestID + '-top-lane'}
      >
        <MeasuredSurfaceContent style={styles.body}>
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
            ref={!centeredContent && recover ? body.bind : undefined}
            collapsable={recover ? false : undefined}
            onLayout={event => {
              if (centeredContent) centered.onBodyLayout(event);
              if (recover) body.invalidate();
            }}
            testID={windowTestID + '-body'}
          >
            {centeredContent ? (
              <CenteredModalActionContent
                contentTop={contentTop}
                contentRef={recover ? body.bind : undefined}
                onLayout={event => {
                  centered.onContentLayout(event);
                  if (recover) body.invalidate();
                }}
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
        </MeasuredSurfaceContent>
      </FloatingTopActionHost>
      {recover && body.clearance && (
        <ModalShortRailCloseEscape
          action={cancelAction}
          ownedSide={rail?.side}
          ownedAxis={rail?.ownedAxis}
          actions={rail ? actions : undefined}
          onAction={id => {
            if (placement.isRailEscapeCurrent(id)) activate(id);
          }}
          onClose={() => {
            if (placement.isRailEscapeCurrent(cancel.id)) onCancel();
          }}
          contentClearance={body.clearance}
          testID={dockTestID + '-rail-escape'}
        />
      )}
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
