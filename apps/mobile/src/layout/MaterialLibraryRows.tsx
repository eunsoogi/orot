import {
  StyleSheet,
  useWindowDimensions,
  View,
  type ViewProps,
} from 'react-native';
import { AppButton } from './AppButton';
import { AppSymbol } from './AppSymbol';
import { appColors } from './appColors';
import { hubSpacing } from './hubSpacing';

/** Library chrome applies the Records gutters once; only actual rows get a surface. */
export const materialLibraryStyles = StyleSheet.create({
  screen: {
    gap: 12,
    minWidth: 0,
    paddingHorizontal: hubSpacing.horizontal,
    paddingTop: hubSpacing.top,
  },
  narrow: { paddingHorizontal: 0 },
  heading: { color: appColors.text, fontSize: 21, fontWeight: '700' },
  description: { color: appColors.secondary, fontSize: 14, lineHeight: 19 },
  group: {
    backgroundColor: appColors.surface,
    borderRadius: 16,
    minWidth: 0,
    paddingHorizontal: 12,
    overflow: 'hidden',
  },
  row: { borderRadius: 0, paddingHorizontal: 0, paddingVertical: 14 },
  divider: {
    borderBottomColor: appColors.border,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
});

/** The route's measured usable lane owns width. Only the page gutter is responsive. */
export function MaterialLibraryScreen({
  children,
  style,
  testID,
}: Pick<ViewProps, 'children' | 'style' | 'testID'>) {
  const { width } = useWindowDimensions();
  return (
    <View
      style={[
        materialLibraryStyles.screen,
        width <= 360 && materialLibraryStyles.narrow,
        style,
      ]}
      testID={testID}
    >
      {children}
    </View>
  );
}

export function MaterialLibraryRows({
  children,
  testID,
  style,
}: Pick<ViewProps, 'children' | 'testID' | 'style'>) {
  return (
    <View style={[materialLibraryStyles.group, style]} testID={testID}>
      {children}
    </View>
  );
}

/** One actionable hit target per row; the accessory has no independent focus. */
export function MaterialLibraryRow({
  divider,
  disabled,
  ...props
}: {
  readonly title: string;
  readonly disabled?: boolean;
  readonly accessibilityLabel?: string;
  readonly titleNumberOfLines?: number;
  readonly summary: string;
  readonly accessibilityHint?: string;
  readonly onPress?: () => void;
  readonly testID: string;
  readonly divider: boolean;
}) {
  return (
    <AppButton
      {...props}
      disabled={disabled || !props.onPress}
      variant="list"
      size="compact"
      style={[
        materialLibraryStyles.row,
        divider && materialLibraryStyles.divider,
      ]}
      trailingContent={
        props.onPress ? (
          <AppSymbol
            name="chevron.right"
            size={16}
            color={appColors.secondary}
          />
        ) : undefined
      }
    />
  );
}
