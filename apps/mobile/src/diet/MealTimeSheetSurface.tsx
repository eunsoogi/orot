import { useState, type ReactNode } from 'react';
import { StyleSheet, useColorScheme, View } from 'react-native';
import {
  SafeAreaView,
  useSafeAreaInsets,
} from 'react-native-safe-area-context';
import { t } from '../i18n';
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
import { useDietFoodSearchRail } from './useDietFoodSearchRail';

type Props = {
  readonly children: ReactNode;
  readonly onCancel: () => void;
  readonly onSave: () => void;
  readonly saveDisabled: boolean;
};

const cancelId = 'page:cancel-meal-time';
const saveId = 'page:save-meal-time';

/** A titleless date-and-time modal uses its own measured geometry, with one
 * stable close and save action in the physical rail or the compact dock. */
export function MealTimeSheetSurface(props: Props) {
  return (
    <MeasuredModalGeometry>
      <MealTimeSheetBody {...props} />
    </MeasuredModalGeometry>
  );
}

function MealTimeSheetBody({
  children,
  onCancel,
  onSave,
  saveDisabled,
}: Props) {
  const [frame, setFrame] = useState<{ width: number; height: number }>();
  const insets = useSafeAreaInsets();
  const measured = useDietFoodSearchRail(frame, insets);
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
      id: cancelId,
      label: t('diet.cancel'),
      accessibilityLabel: t('diet.cancel'),
      systemImageName: 'xmark',
      railAnchor: 'top',
      testID: 'diet-meal-time-cancel',
    },
    {
      id: saveId,
      label: t('diet.time.save'),
      accessibilityLabel: t('diet.time.save'),
      systemImageName: 'checkmark',
      primary: true,
      disabled: saveDisabled,
      railAnchor: 'top',
      testID: 'diet-meal-time-save',
    },
  ];
  const activate = (id: string) => {
    if (id === cancelId) onCancel();
    if (id === saveId && !saveDisabled) onSave();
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
      testID="diet-meal-time-actions"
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
      onLayout={({ nativeEvent: { layout } }) => {
        setFrame(previous =>
          previous?.width === layout.width && previous.height === layout.height
            ? previous
            : { width: layout.width, height: layout.height },
        );
      }}
      style={styles.window}
      testID="diet-meal-time-window"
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
