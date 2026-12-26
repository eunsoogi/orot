import { useDirectActionPages } from './useDirectActionPages';
import { ScrollView, StyleSheet, View } from 'react-native';
import { GlassIconButton } from '../layout/GlassIconButton';
import { NAVIGATION_MINIMUM_ACTION_TARGET as target } from './navigationLayout';
import type { NavigationGlassAction } from './NavigationGlassSurface';

/** Page the original direct controls in one measured escape slot. */
export function MeasuredEscapeActions({
  actions,
  activate,
  isCurrent,
  testID,
  owner = testID,
}: {
  readonly actions: readonly NavigationGlassAction[];
  readonly activate: (id: string) => void;
  readonly isCurrent: () => boolean;
  readonly testID: string;
  readonly owner?: string;
}) {
  const page = useDirectActionPages({
    owner,
    pages: actions.map(action => [action.id]),
    extent: target,
    horizontal: true,
    isCurrent,
    preferred: actions.find(action => !action.disabled && !action.busy)?.id,
  });
  return (
    <ScrollView
      horizontal
      pagingEnabled
      bounces={false}
      showsHorizontalScrollIndicator={actions.length > 1}
      ref={page.scroll}
      contentOffset={page.initialOffset}
      style={styles.viewport}
      testID={testID}
      scrollEventThrottle={16}
      onScroll={page.onScroll}
    >
      {actions.map((action, index) => (
        <View
          key={action.id}
          style={{ width: target, height: target }}
          pointerEvents={page.index === index ? 'auto' : 'none'}
          accessibilityElementsHidden={page.index !== index}
          importantForAccessibility={
            page.index === index ? 'auto' : 'no-hide-descendants'
          }
        >
          <GlassIconButton
            navigationAction={action}
            accessibilityLabel={action.accessibilityLabel}
            accessibilityHint={action.accessibilityHint}
            accessibilityState={{
              disabled: action.disabled,
              busy: action.busy,
              selected: action.selected,
            }}
            disabled={action.disabled || action.busy}
            symbolName={action.systemImageName ?? ''}
            style={{ width: target, height: target }}
            onPress={() => {
              if (
                page.canActivate(index, action.id) &&
                !action.disabled &&
                !action.busy
              )
                activate(action.id);
            }}
            testID={action.testID}
          />
        </View>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  viewport: { direction: 'ltr', width: target, height: target, flexGrow: 0 },
});
