import { StyleSheet, View } from 'react-native';
import type { NavigationGlassAction } from '../navigation/NavigationGlassSurface';
import { GlassIconButton } from './GlassIconButton';
import { topActionGap, topActionTarget } from './floatingTopActionGeometry';

export type FloatingTopAction = NavigationGlassAction & {
  readonly neutralSelection?: true;
};

/**
 * The only place that draws buttons at the top of a screen, a modal or a viewer.
 * It lies over the content: it reserves no row, paints no band, and a touch
 * beside a button reaches what is under it.
 */
export function FloatingTopActionRow({
  actions,
  onAction,
  top,
  trailing,
  testID,
}: {
  readonly actions: readonly FloatingTopAction[];
  readonly onAction: (id: string) => void;
  readonly top: number;
  readonly trailing: number;
  readonly testID: string;
}) {
  return (
    <View
      pointerEvents="box-none"
      style={[styles.row, { top, right: trailing }]}
      testID={testID}
    >
      {actions.map(action => (
        <GlassIconButton
          key={action.id}
          navigationAction={action}
          accessibilityRole="button"
          accessibilityHint={action.accessibilityHint}
          accessibilityLabel={action.accessibilityLabel ?? action.label}
          accessibilityState={{
            disabled: action.disabled,
            busy: action.busy,
            selected: action.selected,
          }}
          disabled={action.disabled}
          onPress={() => {
            if (!action.disabled) onAction(action.id);
          }}
          style={styles.target}
          symbolName={action.systemImageName ?? 'ellipsis'}
          testID={action.testID}
        />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    position: 'absolute',
    zIndex: 2,
    flexDirection: 'row',
    gap: topActionGap,
  },
  target: { width: topActionTarget, height: topActionTarget },
});
