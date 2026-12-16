import { useState } from 'react';
import { StyleSheet, View, useWindowDimensions } from 'react-native';
import { t } from '../i18n';
import { GlassIconButton } from '../layout/GlassIconButton';
import { PageHeading } from '../layout/PageHeading';
import { pageHeadingHorizontalInset } from '../layout/pageHeadingPresentation';
import { appFontSizes } from '../layout/appTypography';
import { useNavigationContentFrame } from '../navigation/navigationContentFrame';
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
  const contentWidth =
    (frame?.availableContentFrame.width ?? width) -
    2 * pageHeadingHorizontalInset;
  const laneWidth = Math.min(contentWidth, measuredWidth ?? contentWidth);
  const inlineActions = showsAdd || showsExport || !!selectionActions?.length;
  // Use full heading width only when large, full-width title glyphs no
  // longer fit beside the stable normal/export reservation.
  const stacked =
    inlineActions &&
    fontScale >= 2 &&
    laneWidth - inlineReserve <
      Array.from(title).length * appFontSizes.pageTitle * fontScale;
  return (
    <View
      style={[
        styles.header,
        inlineActions && !stacked && styles.inline,
        stacked && styles.stacked,
      ]}
      testID="diet-home-title-row"
      onLayout={({ nativeEvent: { layout } }) => {
        if (Number.isFinite(layout.width) && layout.width > 0)
          setMeasuredWidth(layout.width);
      }}
    >
      <PageHeading
        accessibilityFocusKey={focusKey}
        style={styles.title}
        testID="diet-title"
      >
        {title}
      </PageHeading>
      <View
        style={[
          styles.actions,
          stacked ? styles.stackedActions : styles.inlineActions,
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
