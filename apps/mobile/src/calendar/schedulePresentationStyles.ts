import { StyleSheet } from 'react-native';
import { appColors } from '../layout/appColors';

/** Layout overrides for the Schedule route; standalone calendar linking keeps its own styling. */
export const schedulePresentationStyles = StyleSheet.create({
  // A fixed-height week already has seven days. Percentage widths can round
  // above the row width and cause Yoga to wrap the last date.
  weekRow: { flexDirection: 'row', flexWrap: 'nowrap', width: '100%' },
  weekCell: { flexBasis: 0, flexGrow: 1, height: '100%', overflow: 'hidden' },
  eventBar: {
    minWidth: 0,
    justifyContent: 'center',
    borderRadius: 4,
    paddingHorizontal: 4,
    paddingVertical: 2,
  },
  flatMonthButton: { backgroundColor: 'transparent' },
  flatSelectedDay: { backgroundColor: appColors.primaryAction },
  flatSelectedDayNumber: { color: appColors.onPrimary, fontWeight: '600' },
  flatTodayDay: { borderColor: appColors.primaryText, borderWidth: 1 },
  flatVisitMarker: { backgroundColor: appColors.warning },
  flatSelectedEventMarker: { backgroundColor: appColors.onPrimary },
  dayInGrid: { width: '100%' },
  fullDateFace: { aspectRatio: undefined, maxWidth: undefined },
  flatEventTime: { color: appColors.secondary, fontSize: 14 },
  flatNextVisit: { gap: 4, paddingVertical: 10 },
});
