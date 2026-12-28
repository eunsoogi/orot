import { useLayoutEffect, useRef } from 'react';
import { StyleSheet, useColorScheme, View } from 'react-native';
import { navigationText } from '../i18n/navigation';
import type { usePhotoViewerRail } from './usePhotoViewerRail';
import { NavigationActionButton } from '../navigation/NavigationActionButton';
import {
  NavigationGlassSurface,
  type NavigationGlassAction,
} from '../navigation/NavigationGlassSurface';
import type { NavigationRouteAction } from '../navigation/useNavigationPrimaryAction';
import { NAVIGATION_CONTEXTUAL_RAIL_STACK_SPACING } from '../navigation/navigationRootLayout';
import { useModalRailActions } from './useModalRailActions';

interface ModalGlassCloseControlProps {
  close: () => void;
  disabled?: boolean;
  testID: string;
  rail?: NonNullable<ReturnType<typeof usePhotoViewerRail>>;
  actionId: string;
  closeAccessibilityLabel?: string;
  railActions?: readonly NavigationRouteAction[];
  back?: boolean;
}

/** The rail and any dismissal escape consume one exact action plan, including
 * compressed direct targets, rather than a nominal sizing prediction. */
export function useModalGlassCloseControl({
  close,
  disabled,
  testID,
  rail,
  railActions = [],
  back = false,
  actionId,
  closeAccessibilityLabel,
}: ModalGlassCloseControlProps) {
  const { label, accessibilityLabel } = back
    ? navigationText.back
    : navigationText.close;
  const symbol = back ? 'chevron.backward' : 'xmark';
  const dismiss = () => {
    if (!disabled) close();
  };
  const actions: NavigationGlassAction[] = [
    {
      id: actionId,
      label,
      accessibilityLabel: closeAccessibilityLabel ?? accessibilityLabel,
      disabled,
      systemImageName: symbol,
      railAnchor: 'top',
      testID,
    },
  ];
  if (rail)
    for (const action of railActions)
      actions.push({
        id: action.id,
        label: action.label,
        accessibilityLabel: action.accessibilityLabel,
        testID: action.testID,
        systemImageName: action.systemImageName,
        disabled: action.disabled,
        busy: action.busy,
        destructive: action.destructive,
        railAnchor: 'top',
      });
  const current = useRef<((id: string) => unknown) | null>(null);
  const activate = (id: string) => {
    // A delayed callback may outlive the sheet, its rail, or an edit transition.
    if (current.current !== activate) return;
    if (id === actionId) return dismiss();
    const action = rail && railActions.find(item => item.id === id);
    if (action && !action.disabled && !action.busy) return action.onPress();
  };
  const placement = useModalRailActions(
    rail,
    actions,
    activate,
    testID,
    JSON.stringify(railActions.map(action => action.registrationRevision)),
  );
  // Capture the exact committed callback on every render, not the next owner.
  useLayoutEffect(() => {
    current.current = activate;
    return () => {
      current.current = null;
    };
  });
  return {
    actionId,
    testID,
    rail,
    railActions,
    placement,
    actions,
    activateRailEscape(id: string) {
      if (placement.isRailEscapeCurrent(id)) activate(id);
    },
    // VoiceOver may dismiss even when no complete touch target fits. It
    // still belongs to the same live presentation, not a retired window.
    activateAccessibilityEscape() {
      if (placement.canActivate()) activate(actionId);
    },
    hasDirectRailClose: placement.keepsRailAction(actionId),
    isRailEscapeCurrent: () => placement.isRailEscapeCurrent(actionId),
  };
}

/** One compact action or the native contextual rail, shared by modal readers and editors. */
export function ModalGlassCloseAction(props: ModalGlassCloseControlProps) {
  const control = useModalGlassCloseControl(props);
  return <ModalGlassCloseSurface control={control} />;
}

export function ModalGlassCloseSurface({
  control,
}: {
  readonly control: ReturnType<typeof useModalGlassCloseControl>;
}) {
  const dark = useColorScheme() === 'dark';
  const { actionId, testID, rail, railActions, placement } = control;
  return (
    <NavigationGlassSurface
      key={JSON.stringify([actionId, testID, railActions.map(item => item.id)])}
      actions={placement.actions}
      scrollRailPlan={placement.scrollRailPlan}
      shortRailMount={placement.shortRailMount}
      actionPresentationRevision={placement.actionPresentationRevision}
      clearChrome={railActions.length > 0 ? true : undefined}
      isPageDock
      layoutMode={rail?.side ?? 'bottom'}
      onAction={({ nativeEvent }) => {
        placement.activate(nativeEvent.id);
      }}
      railTopInset={rail?.top}
      railBottomInset={rail?.bottom}
      railRightInset={rail?.edge}
      railAvailableHeight={rail?.height}
      style={
        rail ? [styles.rail, { width: rail.controlWidth }] : styles.compact
      }
      fallbackStyle={rail ? undefined : styles.compactFallback}
      testID={testID + '-surface'}
    >
      <View
        style={
          rail
            ? {
                paddingTop: rail.top,
                gap: NAVIGATION_CONTEXTUAL_RAIL_STACK_SPACING,
                ...(rail.side === 'left'
                  ? { paddingLeft: rail.edge }
                  : { paddingRight: rail.edge }),
              }
            : undefined
        }
      >
        {placement.actions.map(action => (
          <NavigationActionButton
            key={action.id}
            accessibilityLabel={action.accessibilityLabel}
            disabled={Boolean(action.disabled)}
            busy={action.busy}
            destructive={action.destructive}
            clearChrome={railActions.length > 0}
            isDarkAppearance={dark}
            onPress={() => placement.activate(action.id)}
            symbol={action.systemImageName}
            circular={!rail}
            rail={Boolean(rail)}
            testID={action.testID}
          />
        ))}
      </View>
    </NavigationGlassSurface>
  );
}

const styles = StyleSheet.create({
  rail: { height: '100%', padding: 0 },
  compact: { width: 72 },
  compactFallback: {
    paddingHorizontal: 0,
    paddingTop: 0,
    paddingBottom: 0,
  },
});
