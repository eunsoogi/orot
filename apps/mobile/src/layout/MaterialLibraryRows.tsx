import {
  FlatList,
  StyleSheet,
  useWindowDimensions,
  View,
  type ViewProps,
  type FlatListProps,
  type PressableProps,
} from 'react-native';
import type { ReactNode } from 'react';
import { AppButton } from './AppButton';
import { AppSymbol } from './AppSymbol';
import { appColors } from './appColors';
import {
  MaterialLibraryFace,
  materialLibraryOutline,
  materialLibraryFacePadding,
} from './MaterialLibrarySwipeRow';
import { hubSpacing } from './hubSpacing';
import { appSpacing } from './appSpacing';
import { useFloatingSettingsLayout } from './floatingSettingsInset';
import { appFontSizes, appLineHeights } from './appTypography';

/** Library chrome applies the Records gutters once; only actual rows get a surface. */
export const materialLibraryStyles = StyleSheet.create({
  screen: {
    gap: appSpacing.md,
    minWidth: 0,
    paddingHorizontal: hubSpacing.horizontal,
    paddingTop: hubSpacing.top,
  },
  // Narrow lanes give rows the full width; only the page title keeps the gutter.
  narrow: { paddingHorizontal: 0 },
  narrowTitle: { paddingHorizontal: hubSpacing.horizontal },
  heading: {
    color: appColors.text,
    fontSize: appFontSizes.title1,
    fontWeight: '700',
  },
  description: {
    color: appColors.secondary,
    fontSize: appFontSizes.subhead,
    lineHeight: appLineHeights.subhead,
  },
  group: {
    backgroundColor: appColors.surface,
    ...materialLibraryOutline,
    paddingHorizontal: appSpacing.md,
  },
  row: {
    borderRadius: 0,
    paddingHorizontal: 0,
    paddingVertical: materialLibraryFacePadding,
  },
  virtualScreen: { flex: 1 },
  underButtons: { paddingTop: 0 },
  virtualHeader: { gap: appSpacing.md, marginBottom: appSpacing.md },
  virtualFooter: { marginTop: appSpacing.md },
  middleStart: { borderTopLeftRadius: 0, borderTopRightRadius: 0 },
  middleEnd: { borderBottomLeftRadius: 0, borderBottomRightRadius: 0 },
  divider: {
    borderBottomColor: appColors.border,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
});

const materialLibraryNarrowWidth = 360;

/** Keeps the Settings page gutter on a library title when a narrow lane
 * removes the screen gutter for full-width rows. */
export function useMaterialLibraryTitleInset() {
  const { width } = useWindowDimensions();
  return width <= materialLibraryNarrowWidth
    ? materialLibraryStyles.narrowTitle
    : undefined;
}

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
        width <= materialLibraryNarrowWidth && materialLibraryStyles.narrow,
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
  rowOwnedPaint = false,
}: Pick<ViewProps, 'children' | 'testID' | 'style'> & {
  readonly rowOwnedPaint?: boolean;
}) {
  return (
    <View
      style={[
        rowOwnedPaint ? materialLibraryOutline : materialLibraryStyles.group,
        style,
      ]}
      testID={testID}
    >
      {children}
    </View>
  );
}

/** A paged picker uses the same clipped group contour without mounting every
 * loaded row. The header/footer scroll with the only measured list owner. */
export function VirtualMaterialLibraryRows<Row>({
  rows,
  renderRow,
  groupTestID,
  ListHeaderComponentStyle,
  ListFooterComponentStyle,
  ...props
}: Omit<FlatListProps<Row>, 'data' | 'renderItem'> & {
  readonly rows: readonly Row[];
  readonly groupTestID: string;
  readonly renderRow: (item: Row, index: number) => ReactNode;
}) {
  // Beside top buttons the sheet already starts its content at the title line,
  // so rows and header scroll on under the buttons.
  const beside = useFloatingSettingsLayout().contentTop !== undefined;
  return (
    <MaterialLibraryScreen
      style={[
        materialLibraryStyles.virtualScreen,
        beside && materialLibraryStyles.underButtons,
      ]}
    >
      <FlatList
        {...props}
        data={rows}
        keyboardShouldPersistTaps="handled"
        ListHeaderComponentStyle={[
          materialLibraryStyles.virtualHeader,
          ListHeaderComponentStyle,
        ]}
        ListFooterComponentStyle={[
          materialLibraryStyles.virtualFooter,
          ListFooterComponentStyle,
        ]}
        renderItem={({ item, index }) => (
          <MaterialLibraryRows
            rowOwnedPaint
            testID={index === 0 ? groupTestID : undefined}
            style={[
              index > 0 && materialLibraryStyles.middleStart,
              index + 1 < rows.length && materialLibraryStyles.middleEnd,
            ]}
          >
            {renderRow(item, index)}
          </MaterialLibraryRows>
        )}
      />
    </MaterialLibraryScreen>
  );
}

/** One actionable hit target per row; the accessory has no independent focus. */
export function MaterialLibraryRow({
  divider,
  disabled,
  insideSwipeFace = false,
  ...props
}: {
  readonly title: string;
  readonly disabled?: boolean;
  readonly accessibilityLabel?: string;
  readonly titleNumberOfLines?: number;
  readonly summary: string;
  readonly accessibilityHint?: string;
  readonly accessibilityActions?: PressableProps['accessibilityActions'];
  readonly onAccessibilityAction?: PressableProps['onAccessibilityAction'];
  readonly onPress?: () => void;
  readonly testID: string;
  readonly divider: boolean;
  readonly insideSwipeFace?: boolean;
}) {
  const button = (
    <AppButton
      {...props}
      disabled={disabled || !props.onPress}
      variant="list"
      size="compact"
      style={materialLibraryStyles.row}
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
  return insideSwipeFace ? (
    button
  ) : (
    <MaterialLibraryFace divider={divider} testID={`${props.testID}-face`}>
      {button}
    </MaterialLibraryFace>
  );
}
