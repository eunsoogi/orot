import { useRef, useState } from 'react';
import {
  I18nManager,
  ScrollView,
  StyleSheet,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import type { NavigationGlassAction } from '../navigation/NavigationGlassSurface';
import { GlassIconButton } from './GlassIconButton';
import { appSpacing } from './appSpacing';
import { NAVIGATION_MINIMUM_ACTION_TARGET } from '../navigation/navigationLayout';

export const measuredFloatingActionTarget = NAVIGATION_MINIMUM_ACTION_TARGET;

/** Put direct controls above the existing layout. Only full native targets consume touch. */
export function MeasuredFloatingActions({
  actions,
  position,
  inDock = false,
  pageSize,
  activate,
  isCurrent,
  testID,
}: {
  readonly actions: readonly NavigationGlassAction[];
  readonly position?: StyleProp<ViewStyle>;
  readonly inDock?: boolean;
  readonly pageSize?: number;
  readonly activate: (id: string) => void;
  readonly isCurrent: () => boolean;
  readonly testID: string;
}) {
  if (!actions.length) return null;
  const activation = (action: NavigationGlassAction) => {
    if (isCurrent() && !action.disabled && !action.busy) activate(action.id);
  };
  return (
    <View
      pointerEvents="box-none"
      style={[inDock ? styles.dock : styles.floating, styles.row, position]}
      testID={testID}
    >
      {pageSize && pageSize < actions.length ? (
        <FloatingActionPages
          key={JSON.stringify([pageSize, actions.map(action => action.id)])}
          actions={actions}
          count={pageSize}
          onAction={activation}
        />
      ) : (
        actions.map(action => (
          <FloatingActionTarget
            key={action.id}
            action={action}
            activate={() => activation(action)}
          />
        ))
      )}
    </View>
  );
}

function FloatingActionTarget({
  action,
  activate,
}: {
  readonly action: NavigationGlassAction;
  readonly activate: () => void;
}) {
  return (
    <GlassIconButton
      navigationAction={action}
      accessibilityRole="button"
      accessibilityLabel={action.accessibilityLabel}
      accessibilityHint={action.accessibilityHint}
      accessibilityState={{
        disabled: action.disabled,
        busy: action.busy,
        selected: action.selected,
      }}
      disabled={action.disabled || action.busy}
      symbolName={action.systemImageName ?? 'ellipsis'}
      onPress={activate}
      style={styles.target}
      testID={action.testID}
    />
  );
}

/** A measured narrow aperture pages the original buttons, never a menu.
 * Start at the first actionable item without changing their ordering. */
function FloatingActionPages({
  actions,
  count,
  onAction,
}: {
  readonly actions: readonly NavigationGlassAction[];
  readonly count: number;
  readonly onAction: (action: NavigationGlassAction) => void;
}) {
  const width =
    count * measuredFloatingActionTarget + (count - 1) * appSpacing.sm;
  const total = Math.ceil(actions.length / count);
  const first = Math.max(
    0,
    actions.findIndex(action => !action.disabled && !action.busy),
  );
  const initial = useRef(Math.floor(first / count)).current;
  const [shown, setShown] = useState<number | undefined>(initial);
  const active = useRef(shown);
  return (
    <ScrollView
      horizontal
      pagingEnabled
      bounces={false}
      showsHorizontalScrollIndicator={false}
      contentOffset={{ x: initial * width, y: 0 }}
      scrollEventThrottle={16}
      style={[styles.pager, { width }]}
      testID="navigation-floating-action-pages"
      onScroll={({ nativeEvent: { contentOffset } }) => {
        const index = Math.round(contentOffset.x / width);
        const extent = index * width;
        const current =
          Math.abs(contentOffset.x - extent) <= 0.5 &&
          index >= 0 &&
          index < total
            ? index
            : undefined;
        active.current = current;
        setShown(current);
      }}
    >
      {Array.from({ length: total }, (_, index) => (
        <View
          key={index}
          style={[
            styles.page,
            I18nManager.isRTL ? styles.rowReverse : styles.rowDirection,
            { width },
          ]}
          pointerEvents={shown === index ? 'auto' : 'none'}
          accessibilityElementsHidden={shown !== index}
          importantForAccessibility={
            shown === index ? 'auto' : 'no-hide-descendants'
          }
        >
          {actions.slice(index * count, (index + 1) * count).map(action => (
            <FloatingActionTarget
              key={action.id}
              action={action}
              activate={() => {
                if (active.current === index) onAction(action);
              }}
            />
          ))}
        </View>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: appSpacing.sm },
  rowDirection: { flexDirection: 'row' },
  rowReverse: { flexDirection: 'row-reverse' },
  floating: { position: 'absolute', zIndex: 2 },
  dock: { alignSelf: 'flex-end', height: measuredFloatingActionTarget },
  pager: {
    direction: 'ltr',
    height: measuredFloatingActionTarget,
    flexGrow: 0,
  },
  page: {
    height: measuredFloatingActionTarget,
    gap: appSpacing.sm,
    flexShrink: 0,
  },
  target: {
    width: measuredFloatingActionTarget,
    height: measuredFloatingActionTarget,
  },
});
