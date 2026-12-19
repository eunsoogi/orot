import { FloatingModalActionHeader } from '../layout/FloatingModalActionHeader';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppSymbol } from '../layout/AppSymbol';
import {
  MeasuredModalCloseButton,
  MeasuredModalGeometry,
  useMeasuredModalClosePlacement,
  useMeasuredModalPresentation,
} from '../layout/MeasuredModalRail';
import { t } from '../i18n';
import { navigationText } from '../i18n/navigation';
import { AppText as Text } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { NavigationModal } from '../navigation/NavigationModal';
import { ScheduleAgendaSelectAction } from './ScheduleAgendaSelectAction';
import { formatCalendarDate } from './calendarMonth';
import type { CalendarMonthDisplayEvent } from './calendarMonthEvents';
import { formatCalendarEventRange } from './dateTime';
import type { CalendarEvent } from './types';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes } from '../layout/appTypography';
import { appRadii } from '../layout/appRadii';

interface ScheduleEventSheetProps {
  readonly date: string;
  readonly event?: CalendarMonthDisplayEvent;
  readonly items: readonly CalendarMonthDisplayEvent[];
  readonly isSelected: (item: CalendarMonthDisplayEvent) => boolean;
  readonly draftActive: boolean;
  readonly selectionDisabled: boolean;
  readonly close: () => void;
  readonly open: (key: string) => void;
  readonly select: (event: CalendarEvent) => void;
}
function titleFor(item: CalendarMonthDisplayEvent) {
  return item.event.calendarEventSnapshot.title || t('calendar.eventNoTitle');
}

/** The sheet previews current event data; only the explicit action starts the existing guarded draft. */
export function ScheduleEventSheet(props: ScheduleEventSheetProps) {
  const { fullWindow, modalProps } = useMeasuredModalPresentation();
  return (
    <NavigationModal
      visible
      {...modalProps}
      allowSwipeDismissal={!fullWindow}
      onRequestClose={props.close}
      testID="schedule-event-sheet"
    >
      <MeasuredModalGeometry>
        <ScheduleEventSheetBody {...props} fullWindow={fullWindow} />
      </MeasuredModalGeometry>
    </NavigationModal>
  );
}

function ScheduleEventSheetBody({
  date,
  event,
  items,
  isSelected,
  draftActive,
  selectionDisabled,
  close,
  open,
  select,
  fullWindow,
}: ScheduleEventSheetProps & { readonly fullWindow: boolean }) {
  const insets = useSafeAreaInsets();
  const { rail, showCompactClose } = useMeasuredModalClosePlacement(0);
  const floatingClose = showCompactClose && fullWindow;
  const heading = (
    <Text accessibilityRole="header" style={styles.title}>
      {event ? titleFor(event) : formatCalendarDate(date)}
    </Text>
  );
  const closeControl = (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={navigationText.close.accessibilityLabel}
      style={styles.close}
      onPress={close}
      testID="schedule-event-sheet-close"
    >
      {fullWindow ? (
        <AppSymbol name="xmark" size={20} />
      ) : (
        <View accessible={false} pointerEvents="none" style={styles.grabber} />
      )}
    </Pressable>
  );
  return (
    <View
      style={styles.shell}
      accessibilityViewIsModal
      onAccessibilityEscape={close}
    >
      <View
        style={[
          styles.shell,
          fullWindow && {
            paddingTop: insets.top,
            paddingBottom: insets.bottom,
          },
          rail?.content,
        ]}
      >
        {showCompactClose &&
          (floatingClose ? (
            <FloatingModalActionHeader
              includeSideInsets
              label={navigationText.close.accessibilityLabel}
              onPress={close}
              gutter={appSpacing.xxl}
              leadingGutter={appSpacing.xxl}
              testID="schedule-event-sheet-close"
            >
              {heading}
            </FloatingModalActionHeader>
          ) : (
            closeControl
          ))}
        <ScrollView
          contentContainerStyle={[
            styles.content,
            floatingClose && { paddingTop: appSpacing.md },
          ]}
        >
          {!floatingClose && heading}
          {event ? (
            <>
              <Text testID="schedule-event-detail-time">
                {formatCalendarEventRange(event.event)}
              </Text>
              {event.isNextVisit ? (
                <Text>{t('calendar.nextVisit')}</Text>
              ) : null}
              {event.canSelect || event.isNextVisit ? (
                <ScheduleAgendaSelectAction
                  title={titleFor(event)}
                  time={formatCalendarEventRange(event.event)}
                  draftSelected={draftActive && isSelected(event)}
                  draftActive={draftActive}
                  savedVisit={event.isNextVisit}
                  disabled={selectionDisabled}
                  onPress={
                    event.canSelect ? () => select(event.event) : undefined
                  }
                  testID={
                    event.canSelect
                      ? `calendar-candidate-${event.event.calendarEventIdentifier}`
                      : 'schedule-saved-visit-selection'
                  }
                />
              ) : null}
            </>
          ) : (
            items.map(item => (
              <Pressable
                key={item.rowKey}
                accessibilityRole="button"
                accessibilityLabel={`${titleFor(item)}, ${formatCalendarEventRange(item.event)}`}
                accessibilityState={{ selected: isSelected(item) }}
                onPress={() => open(item.rowKey)}
                style={styles.item}
              >
                <Text style={styles.itemTitle}>{titleFor(item)}</Text>
                <Text>{formatCalendarEventRange(item.event)}</Text>
              </Pressable>
            ))
          )}
        </ScrollView>
      </View>
      {rail && (
        <MeasuredModalCloseButton
          measurement={rail}
          close={close}
          label={navigationText.close.accessibilityLabel}
          testID="schedule-event-sheet-close"
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  shell: { flex: 1, backgroundColor: appColors.background },
  close: {
    alignSelf: 'center',
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  grabber: {
    width: 36,
    height: 5,
    borderRadius: appRadii.full,
    backgroundColor: appColors.secondary,
  },
  content: {
    paddingHorizontal: appSpacing.xxl,
    paddingBottom: appSpacing.wide,
    gap: appSpacing.md,
  },
  title: {
    color: appColors.text,
    fontSize: appFontSizes.sectionLarge,
    fontWeight: '700',
  },
  item: {
    minHeight: 44,
    paddingVertical: appSpacing.sm,
    borderBottomColor: appColors.border,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  itemTitle: { fontWeight: '600' },
});
