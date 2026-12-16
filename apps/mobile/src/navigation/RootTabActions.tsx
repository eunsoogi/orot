import { useContext, useEffect, useRef } from 'react';
import { Animated, Easing, Pressable, StyleSheet } from 'react-native';
import type { NavigationController } from './navigationController';
import type { NavigationRootTabs } from './rootTabs';
import { rootTabItems } from './rootTabs';
import {
  appColors,
  resolveAppColors,
  useResolvedAppColors,
} from '../layout/appColors';
import { COMPACT_APP_SYMBOL_POINT_SIZE } from '../layout/iconSizing';
import { settleNavigationRequest } from './nativeNavigationActions';
import { NavigationMotionContext } from './NavigationMotionContext';
import { ROOT_TAB_TOUCH_TARGET_HEIGHT } from './navigationLayout';
import { appSpacing } from '../layout/appSpacing';

interface RootTabActionsProps<Name extends string> {
  readonly controller: NavigationController<Name>;
  readonly disabled: boolean;
  readonly hideSettings?: boolean;
  readonly rootTabs: NavigationRootTabs;
}

/** Routes guarded tab changes and animates a selection that is also exposed to accessibility. */
export function RootTabActions<Name extends string>({
  controller,
  disabled,
  rootTabs,
  hideSettings = false,
}: RootTabActionsProps<Name>) {
  return (
    <>
      {rootTabItems
        .filter(item => !hideSettings || item.id !== 'settings')
        .map(item => (
          <RootTabAction
            key={item.id}
            accessibilityLabel={item.accessibilityLabel}
            disabled={disabled}
            item={item}
            onPress={() => {
              if (rootTabs.activeTab === item.id) return;
              settleNavigationRequest(
                controller.requestTabSwitch(() => rootTabs.onSelect(item.id)),
              );
            }}
            selected={rootTabs.activeTab === item.id}
          />
        ))}
    </>
  );
}

/** Animates one tab's visual selection while updating its accessibility state immediately. */
function RootTabAction({
  item,
  accessibilityLabel,
  disabled,
  onPress,
  selected,
}: {
  readonly item: (typeof rootTabItems)[number];
  readonly accessibilityLabel: string;
  readonly disabled: boolean;
  readonly onPress: () => void;
  readonly selected: boolean;
}) {
  const reduceMotion = useContext(NavigationMotionContext);
  const palette = useResolvedAppColors();
  const selectionProgress = useRef(
    new Animated.Value(selected ? 1 : 0),
  ).current;
  const previousSelection = useRef(selected);
  const unselectedForeground = palette.secondary;
  const foregroundColor = selectionProgress.interpolate({
    inputRange: [0, 1],
    outputRange: [unselectedForeground, resolveAppColors('light').onPrimary],
  });

  useEffect(() => {
    if (reduceMotion) {
      selectionProgress.stopAnimation();
      selectionProgress.setValue(selected ? 1 : 0);
      previousSelection.current = selected;
      return;
    }
    if (previousSelection.current === selected) return;
    previousSelection.current = selected;

    const animation = Animated.timing(selectionProgress, {
      toValue: selected ? 1 : 0,
      duration: 140,
      easing: Easing.out(Easing.cubic),
      // Color interpolation needs the JS driver; the native iOS bar animates in UIKit.
      useNativeDriver: false,
    });
    animation.start();
    return () => animation.stop();
  }, [reduceMotion, selected, selectionProgress]);

  return (
    <Pressable
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="button"
      accessibilityState={{ selected, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={styles.tab}
      testID={item.testID}
    >
      <Animated.View
        accessibilityElementsHidden
        pointerEvents="none"
        style={[styles.selectedBackground, { opacity: selectionProgress }]}
      />
      <Animated.Text
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={[styles.symbol, { color: foregroundColor }]}
      >
        {item.fallbackSymbol}
      </Animated.Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  tab: {
    alignItems: 'center',
    borderRadius: ROOT_TAB_TOUCH_TARGET_HEIGHT / 2,
    gap: appSpacing.micro,
    flex: 1,
    justifyContent: 'center',
    minHeight: ROOT_TAB_TOUCH_TARGET_HEIGHT,
    minWidth: 44,
    overflow: 'hidden',
    paddingHorizontal: appSpacing.tight,
    position: 'relative',
  },
  selectedBackground: {
    backgroundColor: appColors.primaryAction,
    borderRadius: ROOT_TAB_TOUCH_TARGET_HEIGHT / 2,
    bottom: 0,
    left: 0,
    position: 'absolute',
    right: 0,
    top: 0,
  },
  // Keep the fallback glyph scale independent from the tab's touch target.
  symbol: {
    fontSize: COMPACT_APP_SYMBOL_POINT_SIZE,
    lineHeight: COMPACT_APP_SYMBOL_POINT_SIZE + 2,
  },
});
