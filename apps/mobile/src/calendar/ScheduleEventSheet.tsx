import { ModalShortRailCloseEscape } from '../layout/ModalShortRailCloseEscape';
import { useMeasuredModalShortCloseContent } from '../layout/useMeasuredModalShortCloseContent';
import { useMemo } from 'react';
import {
  FloatingTopActionHost,
  topCloseAction,
} from '../layout/FloatingTopActionHost';
import { PageTitleText } from '../layout/PageTitleText';
import { pageHeadingStyles } from '../layout/pageHeadingPresentation';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useMeasuredSurfaceInsets } from '../navigation/MeasuredNavigationSurface';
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
  const insets = useMeasuredSurfaceInsets();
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
  const floatingClose = showCompactClose && fullWindow;
  const closeAction = topCloseAction(
    'page:schedule-close',
    'schedule-event-sheet-close',
    navigationText.close.accessibilityLabel,
    navigationText.close.label,
  );
  const picked = event ? isSelected(event) : false;
  const preview = useMemo(
    () => [date, event ?? items, picked, draftActive, selectionDisabled],
    [date, event, items, picked, draftActive, selectionDisabled],
  );
  const body = useMeasuredModalShortCloseContent(recoverClose, preview);
  const heading = (
    <PageTitleText style={styles.title}>
      {event ? titleFor(event) : formatCalendarDate(date)}
    </PageTitleText>
  );
  const closeControl = (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={navigationText.close.accessibilityLabel}
      style={styles.close}
      onPress={activateCompactClose}
      testID="schedule-event-sheet-close"
    >
      <View accessible={false} pointerEvents="none" style={styles.grabber} />
    </Pressable>
  );
  return (
    <View
      style={styles.shell}
      accessibilityViewIsModal
      ref={body.root}
      onLayout={recoverClose ? body.invalidate : undefined}
      onAccessibilityEscape={activateAccessibilityEscape}
    >
      <FloatingTopActionHost
        actions={floatingClose ? [closeAction] : []}
        onAction={activateCompactClose}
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
          {showCompactClose && !floatingClose && closeControl}
          <ScrollView
            ref={body.scroll}
            onLayout={recoverClose ? body.invalidate : undefined}
            onContentSizeChange={recoverClose ? body.invalidate : undefined}
            onScroll={recoverClose ? body.onScroll : undefined}
            bounces={recoverClose ? false : undefined}
            contentContainerStyle={[
              styles.content,
              floatingClose && {
                paddingTop: pageHeadingStyles.inset.paddingTop,
              },
            ]}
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
        </View>
      </FloatingTopActionHost>
      {recoverClose && body.clearance && (
        <ModalShortRailCloseEscape
          action={closeAction}
          onClose={activateRailEscape}
          ownedSide={rail?.rail.side}
          ownedAxis={rail?.rail.ownedAxis}
          testID="schedule-event-sheet-close-escape"
          contentClearance={body.clearance}
        />
      )}
      {rail && <MeasuredModalCloseButton measurement={rail} />}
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
