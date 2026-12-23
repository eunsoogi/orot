import { ModalShortRailCloseEscape } from '../layout/ModalShortRailCloseEscape';
import { useMeasuredModalShortCloseContent } from '../layout/useMeasuredModalShortCloseContent';
import { useMemo } from 'react';
import { MeasuredModalActionSurface } from '../layout/MeasuredModalActionSurface';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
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
  const {
    rail,
    showCompactClose,
    recoverClose,
    activateCompactClose,
    activateRailEscape,
    activateAccessibilityEscape,
  } = useMeasuredModalClosePlacement(0, close, fullWindow, {
    testID: 'schedule-event-sheet-close',
    label: navigationText.close.accessibilityLabel,
    allowEscape: fullWindow,
  });
  const picked = event ? isSelected(event) : false;
  const preview = useMemo(
    () => [date, event ?? items, picked, draftActive, selectionDisabled],
    [date, event, items, picked, draftActive, selectionDisabled],
  );
  const body = useMeasuredModalShortCloseContent(recoverClose, preview);
  const heading = (
    <Text accessibilityRole="header" style={styles.title}>
      {event ? titleFor(event) : formatCalendarDate(date)}
    </Text>
  );
  return (
    <View
      style={styles.shell}
      accessibilityViewIsModal
      ref={body.root}
      onLayout={recoverClose ? body.invalidate : undefined}
      onAccessibilityEscape={activateAccessibilityEscape}
    >
      <MeasuredModalActionSurface
        contentStyle={[
          styles.shell,
          fullWindow && {
            paddingTop: insets.top,
            paddingBottom: insets.bottom,
          },
          rail?.content,
        ]}
        close={
          showCompactClose
            ? {
                label: navigationText.close.accessibilityLabel,
                onPress: activateCompactClose,
                gutter: appSpacing.xxl,
                testID: 'schedule-event-sheet-close',
              }
            : undefined
        }
      >
        <ScrollView
          ref={body.scroll}
          onLayout={recoverClose ? body.invalidate : undefined}
          onContentSizeChange={recoverClose ? body.invalidate : undefined}
          onScroll={recoverClose ? body.onScroll : undefined}
          bounces={recoverClose ? false : undefined}
          contentContainerStyle={styles.content}
        >
          {heading}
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
                  draftSelected={draftActive && picked}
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
      </MeasuredModalActionSurface>
      {recoverClose && body.clearance && (
        <ModalShortRailCloseEscape
          action={{
            id: 'page:schedule-close',
            label: navigationText.close.label,
            accessibilityLabel: navigationText.close.accessibilityLabel,
            testID: 'schedule-event-sheet-close',
          }}
          onClose={activateRailEscape}
          testID="schedule-event-sheet-close-escape"
          contentClearance={body.clearance}
        />
      )}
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
