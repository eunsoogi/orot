import type { ComponentProps, ComponentRef } from 'react';
import {
  StyleSheet,
  useWindowDimensions,
  type LayoutChangeEvent,
  type Text,
} from 'react-native';
import { AppText } from './AppText';
import { appFontSizes } from './appTypography';
import {
  useFloatingSettingsLayout,
  useReportFloatingSettingsTitle,
} from './floatingSettingsInset';
import { topActionTarget, topActionGutter } from './floatingTopActionGeometry';
import { pageHeadingStyles } from './pageHeadingPresentation';
import { useAccessibilityFocus } from './useAccessibilityFocus';

type Props = Omit<
  ComponentProps<typeof AppText>,
  'ref' | 'accessibilityRole'
> & {
  /** Moves VoiceOver to the title whenever this changes to a value. */
  readonly accessibilityFocusKey?: string | null;
  readonly onAccessibilityFocus?: () => void;
  /** Where the title starts below the safe top, or the edge of its sheet. */
  readonly restTop?: number;
};

const size = (value: unknown) => (typeof value === 'number' ? value : 0);

/**
 * The title of a screen, a sheet or a window, in any size. It leaves the top
 * buttons their room on its line, or starts below them, and gives Settings its
 * height on a page without other buttons.
 */
export function PageTitleText({
  accessibilityFocusKey,
  onAccessibilityFocus,
  restTop = pageHeadingStyles.inset.paddingTop,
  style,
  onLayout,
  ...props
}: Props) {
  const { fontScale } = useWindowDimensions();
  const { inset, title } = useFloatingSettingsLayout();
  const ref = useAccessibilityFocus<ComponentRef<typeof Text>>(
    accessibilityFocusKey,
    true,
    onAccessibilityFocus,
  );
  const report = useReportFloatingSettingsTitle(ref);
  const beside = () => {
    if (!title)
      // The inset is from the edge of the screen; the page already keeps its gutter.
      return inset ? { paddingEnd: inset - topActionGutter } : undefined;
    const flat = StyleSheet.flatten(style) ?? {};
    const own = size(flat.paddingTop);
    if (title.below !== undefined)
      return { paddingTop: Math.max(own, title.below - restTop) };
    const line =
      (flat.lineHeight ?? flat.fontSize ?? appFontSizes.body) * fontScale;
    const under = topActionTarget / 2 - line / 2;
    return {
      paddingEnd:
        title.inset +
        size(flat.paddingEnd ?? flat.paddingRight ?? flat.paddingHorizontal),
      // The first line of a smaller title is on the line of the buttons too.
      paddingTop: Math.max(own, title.line - restTop - line / 2),
      // What follows a title lower than its buttons starts below them.
      ...(under > 1 && {
        marginBottom: under + size(flat.marginBottom),
      }),
    };
  };
  const placed = beside();
  return (
    <AppText
      {...props}
      accessibilityRole="header"
      ref={ref}
      onLayout={
        report && onLayout
          ? (event: LayoutChangeEvent) => {
              report(event);
              onLayout(event);
            }
          : (report ?? onLayout)
      }
      style={placed ? [style, placed] : style}
    />
  );
}
