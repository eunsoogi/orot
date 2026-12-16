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

/** One compact action or the native contextual rail, shared by modal readers and editors. */
export function ModalGlassCloseAction({
  close,
  disabled,
  testID,
  rail,
  railAction,
  back = false,
  actionId,
}: {
  close: () => void;
  disabled?: boolean;
  testID: string;
  rail?: NonNullable<ReturnType<typeof usePhotoViewerRail>>;
  actionId: string;
  railAction?: NavigationRouteAction;
  back?: boolean;
}) {
  const dark = useColorScheme() === 'dark';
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
      accessibilityLabel,
      disabled,
      systemImageName: symbol,
      railAnchor: 'top',
      testID,
    },
  ];
  if (rail && railAction)
    actions.push({
      id: railAction.id,
      label: railAction.label,
      accessibilityLabel: railAction.accessibilityLabel,
      testID: railAction.testID,
      systemImageName: railAction.systemImageName,
      disabled: railAction.disabled,
      busy: railAction.busy,
      railAnchor: 'top',
    });
  const activate = (id: string) => {
    if (id === actionId) dismiss();
    else if (
      rail &&
      railAction?.id === id &&
      !railAction.disabled &&
      !railAction.busy
    )
      return railAction.onPress();
  };
  return (
    <NavigationGlassSurface
      actions={actions}
      isPageDock
      layoutMode={rail?.side ?? 'bottom'}
      onAction={({ nativeEvent }) => {
        activate(nativeEvent.id);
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
        {actions.map(action => (
          <NavigationActionButton
            key={action.id}
            accessibilityLabel={action.accessibilityLabel}
            disabled={Boolean(action.disabled)}
            isDarkAppearance={dark}
            onPress={() => activate(action.id)}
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
