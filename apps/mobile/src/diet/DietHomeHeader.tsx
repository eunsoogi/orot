import { useState } from 'react';
import {
  I18nManager,
  StyleSheet,
  View,
  useWindowDimensions,
} from 'react-native';
import { t } from '../i18n';
import { GlassIconButton } from '../layout/GlassIconButton';
import { useFloatingSettingsLayout } from '../layout/floatingSettingsInset';
import { PageHeading } from '../layout/PageHeading';
import { pageHeadingHorizontalInset } from '../layout/pageHeadingPresentation';
import { appFontSizes } from '../layout/appTypography';
import { NavigationFloatingRouteTitle } from '../navigation/NavigationRouteFloatingHeader';
import { useNavigationContentFrame } from '../navigation/navigationContentFrame';
import { planDietHomeBelowGear } from './dietHomeBelowGearLayout';
import { appRadii } from '../layout/appRadii';
import { appSpacing } from '../layout/appSpacing';
import {
  DietHomeHeaderControls,
  type DietHomeControls,
} from './DietHomeHeaderControls';
import { useDietHomeCompactActions } from './useDietHomeCompactActions';

const actionSize = 44;
const actionGap = appSpacing.sm;
const maxActionCount = 3;
const actionRunWidth =
  maxActionCount * actionSize + (maxActionCount - 1) * actionGap;
const inlineReserve = actionRunWidth + actionGap;

/** "식단" with "내보내기" left of "+" when the Duo rail does not carry them (DESIGN_SPEC 5.1). */
export function DietHomeHeader({
  focusKey,
  canOpenMenu,
  ...controls
}: DietHomeControls & {
  /** Moves VoiceOver to "식단" when the undo bar leaves (#3388). */
  readonly focusKey?: string | null;
  readonly canOpenMenu?: () => boolean | undefined;
}) {
  const { showsAdd, showsExport, selectionActions } = controls;
  const title = t('diet.title');
  const { width, fontScale } = useWindowDimensions();
  const frame = useNavigationContentFrame();
  const [measuredWidth, setMeasuredWidth] = useState<number>();
  const [titleHeight, setTitleHeight] = useState(0);
  const contentWidth =
    (frame?.availableContentFrame.width ?? width) -
    2 * pageHeadingHorizontalInset;
  const { inset: trailing, clearBelow } = useFloatingSettingsLayout();
  const headingWidth = Math.min(contentWidth, measuredWidth ?? contentWidth);
  const laneWidth = Math.max(0, headingWidth - trailing);
  const actionCount =
    Number(showsAdd) + Number(showsExport) + (selectionActions?.length ?? 0);
  const inlineActions = actionCount > 0;
  // If Gear would wrap the full action group, keep it on one row in the
  // existing clear band below Gear when the whole heading width can fit it.
  const belowSettings =
    inlineActions &&
    clearBelow !== undefined &&
    (laneWidth < actionSize ||
      (laneWidth < actionRunWidth && headingWidth >= actionRunWidth));
  const options = {
    frame,
    headingWidth,
    titleHeight,
    trailing,
    rtl: I18nManager.isRTL,
    target: actionSize,
    gap: actionGap,
  };
  const below = belowSettings
    ? planDietHomeBelowGear({ ...options, clearBelow, count: maxActionCount })
    : undefined;
  const needsMenu = belowSettings && !below;
  const more =
    belowSettings && !below
      ? planDietHomeBelowGear({ ...options, clearBelow, count: 1 })
      : undefined;
  const titleMenu = needsMenu && !more;
  const menu = useDietHomeCompactActions(controls, needsMenu, canOpenMenu);
  const position = below ?? more;
  const titleWidth =
    Array.from(title).length * appFontSizes.pageTitle * fontScale;
  // Normal and export selection share this row. Choose its lane for the
  // widest real action group so switching modes does not move the content.
  const stacked =
    inlineActions &&
    (belowSettings ||
      ((fontScale >= 2 || trailing > 0) &&
        laneWidth - inlineReserve < titleWidth));
  const heading = (
    <NavigationFloatingRouteTitle
      accessibilityAction={
        titleMenu
          ? {
              title,
              label: menu.accessibilityLabel,
              focusKey,
              onPress: menu.onPress,
            }
          : undefined
      }
    >
      <PageHeading
        handlesFloatingSettings
        accessibilityFocusKey={titleMenu ? undefined : focusKey}
        style={styles.title}
        testID="diet-title"
      >
        {title}
      </PageHeading>
    </NavigationFloatingRouteTitle>
  );
  return (
    <View
      style={[
        styles.header,
        inlineActions && !stacked && styles.inline,
        stacked && styles.stacked,
        trailing > 0 &&
          !belowSettings && {
            paddingEnd:
              trailing + (inlineActions && !stacked ? inlineReserve : 0),
          },
      ]}
      testID="diet-home-title-row"
      onLayout={({ nativeEvent: { layout } }) => {
        if (Number.isFinite(layout.width) && layout.width > 0)
          setMeasuredWidth(layout.width);
      }}
    >
      <View
        onLayout={({ nativeEvent: { layout } }) => {
          if (Number.isFinite(layout.height) && layout.height > 0)
            setTitleHeight(layout.height);
        }}
        testID="diet-home-title-content"
        style={belowSettings ? { paddingEnd: trailing } : undefined}
      >
        {heading}
      </View>
      {titleMenu ? null : (
        <View
          style={[
            styles.actions,
            stacked ? styles.stackedActions : styles.inlineActions,
            trailing > 0 && !stacked && { end: trailing },
            position && styles.positionedActions,
            position &&
              (position.start === undefined
                ? styles.positionedActionsEnd
                : styles.positionedActionsStart),
            position && { width: position.width },
            position?.reservedFlowHeight
              ? [
                  styles.reservedFlowActions,
                  { minHeight: position.reservedFlowHeight },
                ]
              : undefined,
            position?.end !== undefined
              ? [
                  styles.absoluteActions,
                  { end: position.end, top: position.offset },
                ]
              : position && {
                  marginStart: position.start,
                  marginTop: position.offset,
                },
          ]}
          testID="diet-home-title-actions"
        >
          {more ? (
            <GlassIconButton
              accessibilityLabel={menu.accessibilityLabel}
              onPress={menu.onPress}
              style={styles.button}
              symbolName="ellipsis"
              testID={menu.testID}
            />
          ) : (
            <DietHomeHeaderControls {...controls} buttonStyle={styles.button} />
          )}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  // The minimum belongs to the touch targets, not the shared heading line.
  header: { minHeight: actionSize, justifyContent: 'flex-start' },
  inline: { paddingEnd: inlineReserve },
  stacked: { gap: actionGap },
  title: { flexShrink: 1 },
  actions: { alignItems: 'center', flexDirection: 'row', gap: actionGap },
  inlineActions: { position: 'absolute', end: 0, top: 0, bottom: 0 },
  stackedActions: { alignSelf: 'flex-end', flexWrap: 'wrap', maxWidth: '100%' },
  positionedActions: { minHeight: actionSize, justifyContent: 'flex-end' },
  positionedActionsStart: { alignSelf: 'flex-start' },
  positionedActionsEnd: { alignSelf: 'flex-end' },
  reservedFlowActions: { alignContent: 'flex-start', alignItems: 'flex-start' },
  absoluteActions: { position: 'absolute' },
  button: {
    borderRadius: appRadii.full,
    height: actionSize,
    width: actionSize,
  },
});
