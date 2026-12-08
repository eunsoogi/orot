import { StyleSheet } from 'react-native';
import { appColors } from '../layout/appColors';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes, appLineHeights } from '../layout/appTypography';
import { appRadii } from '../layout/appRadii';

export const calendarStyles = StyleSheet.create({
  screen: { flex: 1 },
  container: {
    flexGrow: 1,
    gap: appSpacing.cozy,
    justifyContent: 'flex-start',
    padding: appSpacing.xl,
    backgroundColor: appColors.background,
  },
  // The injected hub header owns its gutters; cancel only this scroll container padding.
  scrollHeader: { marginHorizontal: -appSpacing.xl, marginTop: -appSpacing.xl },
  flatContainer: { backgroundColor: 'transparent', paddingTop: appSpacing.xxl },
  flatMonth: {
    backgroundColor: 'transparent',
    paddingHorizontal: 0,
    gap: appSpacing.sm,
    paddingVertical: 0,
  },
  flatCard: {
    gap: appSpacing.compact,
    borderTopColor: appColors.border,
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingVertical: appSpacing.cozy,
  },
  heading: { gap: appSpacing.tight },
  pageSections: { gap: appSpacing.lg },
  subtitle: {
    color: appColors.secondary,
    fontSize: appFontSizes.headline,
    lineHeight: appLineHeights.body,
  },
  message: {
    color: appColors.secondary,
    fontSize: appFontSizes.subhead,
    lineHeight: appLineHeights.subhead,
  },
  card: {
    backgroundColor: appColors.surface,
    borderRadius: appRadii.xl,
    gap: appSpacing.md,
    padding: appSpacing.xl,
  },
  eventTitle: {
    color: appColors.text,
    flexShrink: 1,
    fontSize: appFontSizes.headline,
    fontWeight: '600',
    minWidth: 0,
  },
  warning: { color: appColors.warning, fontSize: appFontSizes.callout },
  error: { color: appColors.danger, fontSize: appFontSizes.callout },
  // A compact seven-column grid keeps each date tappable without pushing the agenda off-screen.
  calendarMonth: {
    backgroundColor: appColors.surface,
    borderColor: appColors.border,
    borderRadius: appRadii.xl,
    borderWidth: 0,
    gap: appSpacing.cozy,
    marginHorizontal: 0,
    paddingHorizontal: appSpacing.sm,
    paddingVertical: appSpacing.cozy,
  },
  calendarQuickActions: {
    alignItems: 'stretch',
    backgroundColor: appColors.surface,
    borderColor: appColors.border,
    borderRadius: appRadii.card,
    borderWidth: 0,
    flexDirection: 'row',
    overflow: 'hidden',
  },
  calendarQuickActionCell: {
    alignItems: 'center',
    flex: 1,
    flexDirection: 'row',
    gap: appSpacing.sm,
    minHeight: 56,
    paddingHorizontal: appSpacing.md,
  },
  calendarQuickActionCopy: { flex: 1, gap: appSpacing.xs },
  calendarQuickActionTitle: {
    color: appColors.text,
    fontSize: appFontSizes.callout,
    fontWeight: '600',
    lineHeight: appLineHeights.subhead,
  },
  calendarQuickActionSubtitle: {
    color: appColors.secondary,
    fontSize: appFontSizes.caption,
    lineHeight: appLineHeights.caption,
  },
  calendarQuickActionDivider: {
    alignSelf: 'center',
    backgroundColor: appColors.border,
    height: 48,
    width: StyleSheet.hairlineWidth,
  },
  calendarMonthHeader: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    minHeight: 44,
  },
  calendarMonthActions: { flexDirection: 'row', gap: appSpacing.sm },
  calendarMonthButton: {
    alignItems: 'center',
    backgroundColor: appColors.primarySoft,
    borderRadius: appRadii.full,
    height: 44,
    justifyContent: 'center',
    width: 44,
  },
  calendarMonthTitle: {
    color: appColors.text,
    flexShrink: 1,
    fontSize: appFontSizes.title1,
    fontWeight: '700',
    textAlign: 'left',
  },
  calendarWeekdayRow: { flexDirection: 'row' },
  calendarWeekday: {
    color: appColors.secondary,
    fontSize: appFontSizes.subhead,
    fontWeight: '600',
    textAlign: 'center',
    width: '14.2857142857%',
  },
  calendarSunday: { color: appColors.danger },
  calendarSaturday: { color: appColors.primaryText },
  // Percent widths keep all weekday and date rows in the same seven-column viewport.
  calendarDateGridContent: { gap: appSpacing.sm, width: '100%' },
  calendarGrid: { flexDirection: 'row', flexWrap: 'wrap', width: '100%' },
  // Keep a full-width button per day while the visible date circle stays compact.
  calendarDay: {
    alignItems: 'center',
    justifyContent: 'flex-start',
    minHeight: 44,
    paddingTop: appSpacing.micro,
    width: '14.2857142857%',
  },
  calendarOutsideDay: { opacity: 0.55 },
  calendarDayFace: {
    alignItems: 'center',
    aspectRatio: 1,
    borderRadius: appRadii.xxl,
    justifyContent: 'center',
    // Keep the visible circle compact when its parent cell stretches; the Pressable target stays separate.
    maxHeight: 44,
    maxWidth: 44,
    width: '100%',
  },
  calendarSelectedDay: { backgroundColor: appColors.border },
  calendarTodayDay: { backgroundColor: appColors.primarySoft },
  calendarSelectedDayNumber: { color: appColors.text },
  calendarTodayDayNumber: { color: appColors.primaryText },
  calendarTodayLabel: {
    color: appColors.primaryText,
    // eslint-disable-next-line orot-design/no-raw-font-size -- 44pt circular day cell and 92pt fixed week row clip larger text.
    fontSize: 10,
    // eslint-disable-next-line orot-design/no-raw-font-size -- 44pt circular day cell and 92pt fixed week row clip larger text.
    lineHeight: 12,
  },
  calendarDayNumber: {
    color: appColors.text,
    fontSize: appFontSizes.body,
    fontWeight: '400',
    lineHeight: appLineHeights.subhead,
  },
  calendarVisitMarker: {
    color: appColors.warning,
    // eslint-disable-next-line orot-design/no-raw-font-size -- 44pt circular day cell and 92pt fixed week row clip larger text.
    fontSize: 9,
    fontWeight: '700',
    // eslint-disable-next-line orot-design/no-raw-font-size -- 44pt circular day cell and 92pt fixed week row clip larger text.
    lineHeight: 10,
  },
  calendarEventMarkers: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: appSpacing.micro,
    height: 4,
  },
  calendarEventMarker: {
    backgroundColor: appColors.primary,
    borderRadius: appRadii.full,
    height: 3,
    width: 3,
  },
  calendarSelectedEventMarker: { backgroundColor: appColors.text },
  calendarSelectedDateEvents: {
    borderColor: appColors.border,
    borderTopWidth: StyleSheet.hairlineWidth,
    gap: appSpacing.compact,
    paddingHorizontal: appSpacing.sm,
    paddingTop: appSpacing.lg,
  },
  calendarSelectedDate: {
    color: appColors.text,
    fontSize: appFontSizes.title2,
    fontWeight: '700',
  },
  calendarSelectedEventList: { gap: appSpacing.compact },
  calendarEventRow: {
    backgroundColor: appColors.background,
    borderRadius: appRadii.md,
    gap: appSpacing.sm,
    minWidth: 0,
    padding: appSpacing.cozy,
  },
  calendarEventTime: {
    color: appColors.text,
    flexShrink: 1,
    minWidth: 0,
  },
  calendarEventHeading: {
    alignItems: 'flex-start',
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: appSpacing.tight,
    minWidth: 0,
  },
  calendarNextVisitBadge: {
    backgroundColor: appColors.surface,
    borderRadius: appRadii.sm,
    color: appColors.text,
    flexShrink: 1,
    fontSize: appFontSizes.caption,
    fontWeight: '600',
    paddingHorizontal: appSpacing.sm,
    paddingVertical: appSpacing.xs,
  },
  calendarSelectEventButton: {
    alignSelf: 'flex-start',
    maxWidth: '100%',
  },
  calendarNotice: { color: appColors.warning, fontSize: appFontSizes.subhead },
});
