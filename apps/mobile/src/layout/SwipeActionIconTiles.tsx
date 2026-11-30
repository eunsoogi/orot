import {
  Platform,
  PlatformColor,
  Pressable,
  StyleSheet,
  View,
} from 'react-native';
import { AppText } from './AppText';
import { AppSymbol } from './AppSymbol';
import { appColors } from './appColors';

const tileSide = 48;
const actionWidth = 54;
const gap = 8;
export function swipeActionIconTileLaneWidth(count: 1 | 2) {
  return count === 1 ? tileSide + gap * 2 : actionWidth * 2 + gap * 3;
}

export interface SwipeActionIconTile {
  readonly label: string;
  readonly caption: string;
  readonly hint?: string;
  readonly symbol: string;
  readonly tone: 'primary' | 'destructive';
  readonly onPress: () => void;
  readonly testID: string;
}

/** Matches the compact circle and caption of native History without inheriting
 * UIKit's full-swipe dispatch. The swipe host owns when actions may run. */
export function SwipeActionIconTiles({
  actions,
  testID,
  disabled,
}: {
  readonly actions: readonly SwipeActionIconTile[];
  readonly disabled: boolean;
  readonly testID: string;
}) {
  return (
    <View style={styles.lane} testID={testID}>
      {actions.map(
        ({ caption, label, hint, symbol, tone, onPress, testID: actionId }) => (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={label}
            accessibilityHint={hint}
            disabled={disabled}
            key={actionId}
            onPress={onPress}
            style={[styles.action, actions.length === 1 && styles.singleAction]}
            testID={actionId}
          >
            <View
              testID={`${actionId}-icon`}
              style={[
                styles.tile,
                tone === 'primary' ? styles.primary : styles.destructive,
              ]}
            >
              <AppSymbol
                name={symbol}
                color={
                  tone === 'primary' ? appColors.onPrimary : appColors.onDanger
                }
                size={20}
              />
            </View>
            <AppText
              accessibilityElementsHidden
              importantForAccessibility="no"
              numberOfLines={1}
              style={styles.caption}
              testID={`${actionId}-caption`}
            >
              {caption}
            </AppText>
          </Pressable>
        ),
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  lane: {
    direction: 'ltr',
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap,
    paddingHorizontal: gap,
  },
  action: { width: actionWidth, minHeight: 44, alignItems: 'center', gap: 2 },
  singleAction: { width: tileSide },
  tile: {
    width: tileSide,
    height: tileSide,
    borderRadius: tileSide / 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  caption: {
    color: appColors.secondary,
    fontSize: 11,
    fontWeight: '500',
  },
  primary: {
    backgroundColor:
      Platform.OS === 'ios'
        ? PlatformColor('systemBlue')
        : appColors.primaryAction,
  },
  destructive: {
    backgroundColor:
      Platform.OS === 'ios'
        ? PlatformColor('systemRed')
        : appColors.dangerAction,
  },
});
