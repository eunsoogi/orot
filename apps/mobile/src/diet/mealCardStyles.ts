import { StyleSheet } from 'react-native';
import { appColors } from '../layout/appColors';
import { appRadii } from '../layout/appRadii';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes, appTypography } from '../layout/appTypography';
import { COMPACT_APP_SYMBOL_POINT_SIZE } from '../layout/iconSizing';

export const dietMealCardMaximumWidth = 440;

/** Width before the same measured grid plan supplies a column width. */
export const dietMealGridCellStyle = {
  width: '100%',
  maxWidth: dietMealCardMaximumWidth,
  minWidth: 0,
} as const;

export const mealCardStyles = StyleSheet.create({
  card: {
    backgroundColor: appColors.surface,
    borderRadius: appRadii.card,
    overflow: 'hidden',
  },
  pressed: { opacity: 0.85 },
  selectedOutline: {
    borderRadius: appRadii.card,
    borderColor: appColors.primaryText,
    borderWidth: 2,
  },
  unselectable: { opacity: 0.55 },
  limited: { opacity: 0.65 },
  selectedBadge: {
    backgroundColor: appColors.primaryAction,
    borderRadius: appRadii.full,
    left: 12,
    paddingHorizontal: appSpacing.compact,
    paddingVertical: appSpacing.xs,
    position: 'absolute',
    top: 12,
  },
  selectedText: {
    color: appColors.onPrimary,
    fontSize: appFontSizes.footnote,
    fontWeight: '700',
  },
  // The card itself is the target. The glyph never participates in row sizing.
  check: {
    position: 'absolute',
    end: 0,
    top: 0,
    bottom: 0,
    justifyContent: 'center',
  },
  reason: { color: appColors.secondary, fontSize: appFontSizes.footnote },
  photoArea: { width: '100%', aspectRatio: 4 / 3 },
  timestamp: {
    left: 12,
    bottom: 12,
    paddingHorizontal: appSpacing.compact,
    paddingVertical: appSpacing.xs,
  },
  body: { gap: appSpacing.sm, padding: appSpacing.lg },
  titleRow: {
    alignItems: 'center',
    flexDirection: 'row',
    flexWrap: 'wrap',
    minWidth: 0,
    gap: appSpacing.sm,
  },
  // Only the interactive list can show this overlay, but reserve its lane
  // in both list modes so selection never changes the text width.
  exportTitleReserve: {
    paddingEnd: COMPACT_APP_SYMBOL_POINT_SIZE + appSpacing.sm,
  },
  slot: {
    color: appColors.text,
    fontSize: appFontSizes.headline,
    fontWeight: '700',
  },
  party: {
    backgroundColor: appColors.primarySoft,
    borderRadius: appRadii.full,
    paddingHorizontal: appSpacing.sm,
    paddingVertical: appSpacing.micro,
    maxWidth: '100%',
  },
  partyText: {
    color: appColors.primaryText,
    fontSize: appFontSizes.footnote,
    fontWeight: '600',
  },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: appSpacing.tight },
  chip: {
    alignItems: 'center',
    flexDirection: 'row',
    flexShrink: 1,
    gap: appSpacing.xs,
    minWidth: 0,
    backgroundColor: appColors.background,
    borderRadius: appRadii.full,
    maxWidth: '100%',
    paddingHorizontal: appSpacing.compact,
    paddingVertical: appSpacing.xs,
  },
  chipText: {
    flexShrink: 1,
    color: appColors.text,
    ...appTypography.subhead,
  },
});
