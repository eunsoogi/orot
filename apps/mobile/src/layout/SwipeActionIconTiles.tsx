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
import { t } from '../i18n';
import { appSpacing } from './appSpacing';
import { appFontSizes } from './appTypography';

const tileSide = 48;
const actionWidth = 54;
const gap = 8;
export function swipeActionIconTileLaneWidth(count: 1 | 2) {
  return count === 1 ? tileSide + gap * 2 : actionWidth * 2 + gap * 3;
}

export type SwipeActionIconTile = {
  readonly label: string;
  readonly hint?: string;
  readonly iconOnly?: boolean;
  readonly symbol: string;
  readonly onPress: () => void;
  readonly testID: string;
} & (
  | { readonly tone: 'primary'; readonly caption: string }
  | { readonly tone: 'destructive' }
);

/** Full accessibility labels remain source-specific; the displayed action does not. */
export function swipeActionCaption(action: SwipeActionIconTile) {
  return action.tone === 'destructive'
    ? t('ragConversation.history.deleteAction')
    : action.caption;
}

type LibraryAction = Pick<
  SwipeActionIconTile,
  'label' | 'hint' | 'onPress' | 'testID'
>;

/** Owners supply only authorized callbacks and spoken names. Keep a caption for
 * Delete alone and supply UIKit with titles in case either disc cannot be drawn. */
export function materialShareDeleteActions(
  remove: LibraryAction,
  share?: LibraryAction,
) {
  const deletion = { ...remove, symbol: 'trash', tone: 'destructive' } as const;
  if (!share) return [deletion] as const;
  return [
    {
      ...share,
      caption: share.label,
      symbol: 'square.and.arrow.up',
      tone: 'primary',
      iconOnly: true,
    },
    { ...deletion, iconOnly: true },
  ] as const;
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
      {actions.map(action => {
        const { label, hint, symbol, tone, onPress, testID: actionId } = action;
        return (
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
            {!action.iconOnly && (
              <AppText
                accessibilityElementsHidden
                importantForAccessibility="no"
                numberOfLines={1}
                style={styles.caption}
                testID={`${actionId}-caption`}
              >
                {swipeActionCaption(action)}
              </AppText>
            )}
          </Pressable>
        );
      })}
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
  action: {
    width: actionWidth,
    minHeight: 44,
    alignItems: 'center',
    gap: appSpacing.micro,
  },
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
    fontSize: appFontSizes.micro,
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
