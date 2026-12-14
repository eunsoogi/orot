import { t } from '../../i18n';
import { useState } from 'react';
import { Pressable, StyleSheet, View, useWindowDimensions } from 'react-native';
import { NavigationEdgeMenuScrollView } from '../../navigation/NavigationEdgeMenuScrollView';
import { useNavigationEdgeMenu } from '../../navigation/navigationEdgeScroll';
import { AdaptiveColumns } from '../../layout/AdaptiveColumns';
import { AppSymbol } from '../../layout/AppSymbol';
import { AppText as Text } from '../../layout/AppText';
import { appColors } from '../../layout/appColors';
import type { EvidenceSourceDetailSection } from './evidenceSourcePresentation';
import { appSpacing } from '../../layout/appSpacing';
import { appRadii } from '../../layout/appRadii';
import { appFontSizes, appLineHeights } from '../../layout/appTypography';

/** Tabs select saved records, never inferred summaries or illustrative health values. */
export function EvidenceSourceSections({
  sections,
  compactSheet,
  routeKey,
  edgeLane,
  onContentLayout,
}: {
  readonly compactSheet?: boolean;
  readonly onContentLayout?: () => void;
  readonly sections: readonly EvidenceSourceDetailSection[];
  readonly routeKey?: string;
  readonly edgeLane?: {
    readonly width: number;
    readonly leftGutter: number;
    readonly rightGutter: number;
  };
}) {
  const [selected, setSelected] = useState(0);
  const [menuOwnerWidth, setMenuOwnerWidth] = useState(0);
  // AdaptiveColumns may narrow its primary region without changing the outer
  // route. Only a real full-width selector can inherit the route's rail.
  const fullMenu =
    edgeLane &&
    menuOwnerWidth > 0 &&
    Math.abs(
      menuOwnerWidth +
        edgeLane.leftGutter +
        edgeLane.rightGutter -
        edgeLane.width,
    ) <= 1;
  const menuEdge = useNavigationEdgeMenu({
    ownerWidth: fullMenu ? edgeLane.width : 0,
    trailingGutter: edgeLane?.rightGutter,
  });
  const [detailWidth, setDetailWidth] = useState<number | null>(null);
  const { fontScale, width } = useWindowDimensions();
  const section = sections[selected] ?? sections[0];
  if (!section) return null;
  const hero = section.hero;
  const rows = section.rows.filter(
    row => !hero?.consumedLabels.includes(row.label),
  );
  const stacked = fontScale > 1.3 || (detailWidth ?? width) < 350;

  // Stable panel children keep the selected source mounted while measured regions reflow.
  const sourceSelection = (
    <NavigationEdgeMenuScrollView
      {...menuEdge}
      accessibilityLabel={t('sourceDisplay.selectSaved')}
      contentContainerStyle={styles.tabs}
      showsHorizontalScrollIndicator={false}
      testID="ai-feature-source-selection"
    >
      {sections.map((item, index) => (
        <Pressable
          key={`${item.title}-${index}`}
          accessibilityRole="tab"
          accessibilityLabel={`${item.title} ${index + 1}`}
          accessibilityState={{ selected: selected === index }}
          onPress={() => setSelected(index)}
          style={[styles.tab, selected === index && styles.selected]}
          testID={`ai-feature-source-section-${index}`}
        >
          <AppSymbol
            name="doc.text"
            size={18}
            color={selected === index ? appColors.onPrimary : appColors.text}
          />
          <Text style={selected === index ? styles.selectedText : undefined}>
            {item.title}
          </Text>
        </Pressable>
      ))}
    </NavigationEdgeMenuScrollView>
  );

  const sourceContent = (
    <View
      onLayout={event => {
        const nextWidth = event.nativeEvent.layout.width;
        if (Number.isFinite(nextWidth)) {
          onContentLayout?.();
          setDetailWidth(previous =>
            previous === nextWidth ? previous : nextWidth,
          );
        }
      }}
      style={compactSheet ? styles.sheetSection : styles.section}
      testID="ai-feature-source-content"
    >
      <View style={styles.category}>
        <AppSymbol name="doc.text" color={appColors.secondary} />
        <Text style={styles.categoryText}>{section.title}</Text>
      </View>
      {hero?.heading ? (
        <Text accessibilityRole="header" style={styles.title}>
          {hero.heading}
        </Text>
      ) : null}
      {hero?.leadingLine ? (
        <Text
          accessibilityLabel={hero.leadingLineAccessibilityLabel}
          style={styles.date}
          testID="ai-feature-source-leading-line"
        >
          {hero.leadingLine}
        </Text>
      ) : null}
      {hero?.value ? (
        <Text selectable style={styles.primaryValue}>
          {hero.value}
        </Text>
      ) : null}
      {hero?.body ? (
        <Text selectable style={styles.body}>
          {hero.body}
        </Text>
      ) : null}
      {hero?.at ? (
        <Text style={styles.date}>
          {hero.atLabel} · {hero.at}
        </Text>
      ) : null}
      {rows.map((row, index) => (
        <View
          key={`${row.label}-${index}`}
          style={[styles.row, stacked && styles.stacked]}
          testID={`ai-feature-source-row-${index}`}
        >
          <Text style={styles.label}>{row.label}</Text>
          <Text
            selectable
            accessibilityLabel={row.accessibilityLabel}
            style={[styles.value, stacked && styles.stackedValue]}
          >
            {row.value}
          </Text>
        </View>
      ))}
    </View>
  );

  return (
    <AdaptiveColumns
      primary={
        <View
          style={styles.pageSections}
          testID="ai-feature-source-selection-owner"
          onLayout={event => setMenuOwnerWidth(event.nativeEvent.layout.width)}
        >
          {!compactSheet || sections.length > 1 ? sourceSelection : null}
          {sourceContent}
        </View>
      }
      routeKey={compactSheet ? undefined : routeKey}
      testID="ai-feature-source-detail-columns"
    />
  );
}

const styles = StyleSheet.create({
  pageSections: { gap: appSpacing.lg },
  tabs: { gap: appSpacing.sm, paddingVertical: appSpacing.xs },
  tab: {
    minHeight: 44,
    paddingHorizontal: appSpacing.lg,
    paddingVertical: appSpacing.compact,
    borderRadius: appRadii.full,
    backgroundColor: appColors.surface,
    flexDirection: 'row',
    alignItems: 'center',
    gap: appSpacing.sm,
  },
  selected: { backgroundColor: appColors.primaryAction },
  selectedText: { color: appColors.onPrimary },
  section: {
    backgroundColor: appColors.surface,
    borderRadius: appRadii.xl,
    gap: appSpacing.md,
    padding: appSpacing.xl,
  },
  sheetSection: {
    backgroundColor: appColors.surface,
    borderRadius: appRadii.lg,
    gap: appSpacing.compact,
    padding: appSpacing.lg,
  },
  category: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: appSpacing.compact,
  },
  categoryText: { color: appColors.secondary, fontSize: appFontSizes.subhead },
  title: { fontSize: appFontSizes.title1, fontWeight: '600' },
  primaryValue: {
    fontSize: appFontSizes.pageTitle,
    fontWeight: '600',
    color: appColors.primaryText,
  },
  body: { fontSize: appFontSizes.body, lineHeight: appLineHeights.body },
  date: {
    fontSize: appFontSizes.subhead,
    lineHeight: appLineHeights.callout,
    color: appColors.secondary,
    marginBottom: appSpacing.sm,
  },
  row: {
    gap: appSpacing.md,
    minHeight: 32,
    paddingTop: appSpacing.md,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: appColors.border,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
  },
  stacked: { flexDirection: 'column', gap: appSpacing.xs },
  label: { color: appColors.secondary, fontSize: appFontSizes.subhead },
  value: {
    flexShrink: 1,
    maxWidth: '68%',
    textAlign: 'right',
    color: appColors.text,
    fontSize: appFontSizes.subhead,
    lineHeight: appLineHeights.callout,
  },
  stackedValue: { maxWidth: '100%', textAlign: 'left' },
});
