import { useState } from 'react';
import { StyleSheet, View, useWindowDimensions } from 'react-native';
import { t } from '../i18n';
import { GlassIconButton } from '../layout/GlassIconButton';
import { useFloatingSettingsLayout } from '../layout/floatingSettingsInset';
import { PageHeading } from '../layout/PageHeading';
import { pageHeadingHorizontalInset } from '../layout/pageHeadingPresentation';
import { appFontSizes } from '../layout/appTypography';
import { NavigationFloatingRouteTitle } from '../navigation/NavigationRouteFloatingHeader';
import {
  useNavigationContentFrame,
  type NavigationContentFrame,
} from '../navigation/navigationContentFrame';
import { appRadii } from '../layout/appRadii';
import { appSpacing } from '../layout/appSpacing';
import type { NavigationRouteAction } from '../navigation/useNavigationPrimaryAction';

const actionSize = 44;
const inlineReserve = 3 * (actionSize + appSpacing.sm);

/** "식단" with "내보내기" left of "+" when the Duo rail does not carry them (DESIGN_SPEC 5.1). */
export function DietHomeHeader({
  busy,
  showsAdd,
  onAdd,
  showsExport,
  selectionActions,
  canExport,
  onExport,
  focusKey,
}: {
  readonly busy: boolean;
  readonly showsAdd: boolean;
  readonly onAdd: () => void;
  readonly showsExport: boolean;
  readonly selectionActions?: readonly NavigationRouteAction[];
  readonly canExport: boolean;
  readonly onExport: () => void;
  /** Moves VoiceOver to "식단" when the undo bar leaves (#3388). */
  readonly focusKey?: string | null;
}) {
  const title = t('diet.title');
  const { width, fontScale } = useWindowDimensions();
  const frame = useNavigationContentFrame();
  const [measuredWidth, setMeasuredWidth] = useState<number>();
  const [titleHeight, setTitleHeight] = useState(0);
  const contentWidth =
    (frame?.availableContentFrame.width ?? width) -
    2 * pageHeadingHorizontalInset;
  const { inset: trailing, clearBelow } = useFloatingSettingsLayout();
  const laneWidth = Math.max(
    0,
    Math.min(contentWidth, measuredWidth ?? contentWidth) - trailing,
  );
  const actionCount =
    Number(showsAdd) + Number(showsExport) + (selectionActions?.length ?? 0);
  const inlineActions = actionCount > 0;
  const belowSettings =
    inlineActions && clearBelow !== undefined && laneWidth < actionSize;
  const belowMargin = belowSettings
    ? Math.max(0, safeActionTop(frame, clearBelow) - titleHeight)
    : 0;
  const titleWidth =
    Array.from(title).length * appFontSizes.pageTitle * fontScale;
  // Preserve the stable normal/export reservation, but reclaim unused slots
  // when the actual title needs them next to the floating accessory.
  const actionReserve =
    trailing && laneWidth - inlineReserve < titleWidth
      ? actionCount * (actionSize + appSpacing.sm)
      : inlineReserve;
  const stacked =
    inlineActions &&
    (belowSettings ||
      ((fontScale >= 2 || trailing > 0) &&
        laneWidth - actionReserve < titleWidth));
  return (
    <View
      style={[
        styles.header,
        inlineActions && !stacked && styles.inline,
        stacked && styles.stacked,
        trailing > 0 &&
          !belowSettings && {
            paddingEnd:
              trailing + (inlineActions && !stacked ? actionReserve : 0),
          },
      ]}
      testID="diet-home-title-row"
      onLayout={({ nativeEvent: { layout } }) => {
        if (Number.isFinite(layout.width) && layout.width > 0)
          setMeasuredWidth(layout.width);
      }}
    >
      <View
        onLayout={({ nativeEvent: { layout } }) =>
          setTitleHeight(layout.height)
        }
        style={belowSettings ? { paddingEnd: trailing } : undefined}
      >
        <NavigationFloatingRouteTitle>
          <PageHeading
            handlesFloatingSettings
            accessibilityFocusKey={focusKey}
            style={styles.title}
            testID="diet-title"
          >
            {title}
          </PageHeading>
        </NavigationFloatingRouteTitle>
      </View>
      <View
        style={[
          styles.actions,
          stacked ? styles.stackedActions : styles.inlineActions,
          trailing > 0 && !stacked && { end: trailing },
          belowSettings && { marginTop: belowMargin, minHeight: actionSize },
        ]}
        testID="diet-home-title-actions"
      >
        {selectionActions?.map(action => (
          <GlassIconButton
            key={action.id}
            accessibilityHint={action.accessibilityHint}
            accessibilityLabel={action.accessibilityLabel ?? action.label}
            accessibilityRole="button"
            accessibilityState={{
              disabled: action.disabled,
              busy: action.busy,
            }}
            disabled={action.disabled}
            onPress={action.onPress}
            style={styles.button}
            symbolName={action.systemImageName ?? 'xmark'}
            testID={action.testID}
          />
        ))}
        {showsExport ? (
          <GlassIconButton
            accessibilityHint={t('diet.export.selectHint')}
            accessibilityLabel={t('diet.export.selectLabel')}
            accessibilityRole="button"
            accessibilityState={{ disabled: !canExport }}
            disabled={!canExport}
            onPress={onExport}
            style={styles.button}
            symbolName="square.and.arrow.up"
            testID="diet-export-select"
          />
        ) : null}
        {showsAdd ? (
          <GlassIconButton
            accessibilityLabel={t('diet.addPhotoLabel')}
            accessibilityRole="button"
            accessibilityState={{ busy }}
            disabled={busy}
            onPress={onAdd}
            // The native control has no intrinsic size; Yoga would collapse it to 0×0.
            style={styles.button}
            symbolName="plus"
            testID="diet-add"
          />
        ) : null}
      </View>
    </View>
  );
}

/** A rare measured obstruction may leave no whole touch target beside Gear.
 * Keep the title's anchor and use the first full-width band below active chrome. */
function safeActionTop(
  frame: NavigationContentFrame | null,
  clearBelow: number,
) {
  let top = clearBelow;
  if (!frame) return top;
  const { x, y, width } = frame.availableContentFrame;
  const regions = frame.reservedRegions.filter(
    region =>
      region.isActive &&
      region.kind === 'occlusion' &&
      region.frame.x < x + width &&
      region.frame.x + region.frame.width > x,
  );
  for (const { frame: rect } of regions.sort((a, b) => a.frame.y - b.frame.y)) {
    if (rect.y < y + top + actionSize && rect.y + rect.height > y + top)
      top = rect.y + rect.height - y + appSpacing.sm;
  }
  return top;
}

const styles = StyleSheet.create({
  // The minimum belongs to the touch targets, not the shared heading line.
  header: { minHeight: actionSize, justifyContent: 'flex-start' },
  inline: { paddingEnd: inlineReserve },
  stacked: { gap: appSpacing.sm },
  title: { flexShrink: 1 },
  actions: { alignItems: 'center', flexDirection: 'row', gap: appSpacing.sm },
  inlineActions: { position: 'absolute', end: 0, top: 0, bottom: 0 },
  stackedActions: { alignSelf: 'flex-end', flexWrap: 'wrap', maxWidth: '100%' },
  button: {
    borderRadius: appRadii.full,
    height: actionSize,
    width: actionSize,
  },
});
