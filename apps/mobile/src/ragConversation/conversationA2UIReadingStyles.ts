import { StyleSheet } from 'react-native';
import type { ConversationA2UINode } from './conversationA2UI';
import { isFinalConversationCaption } from './conversationA2UICaptionTask';
import { a2uiSurfaceStyles } from './conversationA2UISurfaceStyles';
import { useConversationA2UIReportAppearance } from './conversationA2UIReportHeader';
import { appColors } from '../layout/appColors';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes, appLineHeights } from '../layout/appTypography';

/** The Health Record Summary reading layout (see `ReportA2UIAppearance`).
 * Sizes are base points that still scale with Dynamic Type; nothing here caps
 * font scaling or fixes a height. */
const a2uiHealthSummaryStyles = StyleSheet.create({
  // The key card keeps its role in the tree but not a tinted, inset surface.
  card: { gap: appSpacing.sm, minWidth: 0 },
  heading: {
    fontSize: appFontSizes.body,
    lineHeight: appLineHeights.body,
    fontWeight: '600',
    color: appColors.text,
    flexShrink: 1,
  },
  body: {
    fontSize: appFontSizes.body,
    lineHeight: appLineHeights.body,
    flexShrink: 1,
  },
  caption: {
    fontSize: appFontSizes.subhead,
    lineHeight: appLineHeights.subhead,
    color: appColors.secondary,
    flexShrink: 1,
  },
  // Whole counts wrap onto the next line; a count wider than the line still
  // wraps inside itself rather than overflowing.
  evidence: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    columnGap: appSpacing.md,
    rowGap: appSpacing.xs,
    minWidth: 0,
  },
  evidenceItem: { maxWidth: '100%', minWidth: 0 },
});

const dailyDetailStyles = {
  ...a2uiHealthSummaryStyles,
  evidence: {
    ...a2uiHealthSummaryStyles.evidence,
    flexWrap: 'nowrap' as const,
    columnGap: appSpacing.xs,
  },
  evidenceItem: { ...a2uiHealthSummaryStyles.evidenceItem, flexShrink: 1 },
};
const dailyOverviewStyles = {
  ...dailyDetailStyles,
  heading: { ...dailyDetailStyles.heading, color: appColors.primaryText },
  body: { ...dailyDetailStyles.body, fontWeight: '700' as const },
};

export type A2UIReadingStyles =
  typeof a2uiHealthSummaryStyles | typeof dailyDetailStyles;

/** The reading styles of the enclosing app-owned report, or undefined for
 * the shared look (every model surface and the other reports). */
export function useA2UIReadingStyles(): A2UIReadingStyles | undefined {
  const appearance = useConversationA2UIReportAppearance();
  if (appearance === 'dailyOverview') return dailyOverviewStyles;
  if (appearance === 'dailyDetail') return dailyDetailStyles;
  return appearance === 'healthSummary' ? a2uiHealthSummaryStyles : undefined;
}

/** A Text node's style: a report heading uses the reading heading; other
 * text keeps its caption or body variant in the active look. */
export function a2uiTextStyle(
  node: Extract<ConversationA2UINode, { component: 'Text' }>,
  reading: A2UIReadingStyles | undefined,
  role: 'header' | undefined,
) {
  if (reading && role === 'header') return reading.heading;
  const look = reading ?? a2uiSurfaceStyles;
  return node.variant === 'caption' || isFinalConversationCaption(node)
    ? look.caption
    : look.body;
}
