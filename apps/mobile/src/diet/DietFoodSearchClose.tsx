import { StyleSheet, useColorScheme, View } from 'react-native';
import { navigationText } from '../i18n/navigation';
import type { DietFoodSearchRail } from './useDietFoodSearchRail';
import { NavigationActionButton } from '../navigation/NavigationActionButton';
import { NavigationGlassSurface } from '../navigation/NavigationGlassSurface';

export function DietFoodSearchClose({
  close,
  disabled,
  testID,
  rail,
  back = false,
}: {
  close: () => void;
  disabled?: boolean;
  testID: string;
  rail?: DietFoodSearchRail;
  back?: boolean;
}) {
  const dark = useColorScheme() === 'dark';
  const { label, accessibilityLabel } = back
    ? navigationText.back
    : navigationText.close;
  const closeAction = back ? 'page:back-food-search' : 'page:close-food-search';
  const symbol = back ? 'chevron.backward' : 'xmark';
  const dismiss = () => {
    if (!disabled) close();
  };
  return (
    <NavigationGlassSurface
      actions={[
        {
          id: closeAction,
          label,
          accessibilityLabel,
          disabled,
          systemImageName: symbol,
          railAnchor: 'top',
          testID,
        },
      ]}
      isPageDock
      layoutMode={rail?.side ?? 'bottom'}
      onAction={({ nativeEvent }) => {
        if (nativeEvent.id === closeAction) dismiss();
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
                ...(rail.side === 'left'
                  ? { paddingLeft: rail.edge }
                  : { paddingRight: rail.edge }),
              }
            : undefined
        }
      >
        <NavigationActionButton
          accessibilityLabel={accessibilityLabel}
          disabled={Boolean(disabled)}
          isDarkAppearance={dark}
          onPress={dismiss}
          symbol={symbol}
          circular={!rail}
          rail={Boolean(rail)}
          testID={testID}
        />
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
