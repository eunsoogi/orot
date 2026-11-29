import {
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentType,
} from 'react';
import type { ScheduleTimelineProtection } from './useScheduleTimelineProtectedScope';
import { ScheduleEventSheet } from './ScheduleEventSheet';
import {
  createScheduleTimelineAdmission,
  type ScheduleTimelineInput,
  type ScheduleTimelineHostProps,
  type ScheduleTimelineSourceLease,
  type TimelineSheet,
  scheduleTimelineWeekValid,
} from './scheduleTimelineProjection';
import { calendarEventsEqual } from './calendarSnapshot';
import type { CalendarEvent } from './types';
import { useScheduleTimelineViewSession } from './useScheduleTimelineViewSession';
import { useScheduleTimelineDisplay } from './useScheduleTimelineDisplay';
import {
  useScheduleTimelineRowAdmission,
  type ScheduleTimelineRowReproof,
} from './useScheduleTimelineRowAdmission';
import {
  useScheduleTimelineNativeSource,
  type NativeScheduleSource,
} from './useScheduleTimelineNativeSource';
export type { ScheduleTimelineHostProps } from './scheduleTimelineProjection';
interface Props {
  readonly Host: ComponentType<ScheduleTimelineHostProps>;
  readonly active: boolean;
  readonly source: ScheduleTimelineSourceLease | null;
  readonly onNativeSource?: (source: NativeScheduleSource) => void;
  readonly reproveRows?: ScheduleTimelineRowReproof;
  readonly protection?: ScheduleTimelineProtection | null;
  readonly routeScope?: ScheduleTimelineSourceLease | null;
  readonly snapshot: Omit<ScheduleTimelineInput, 'revision'>;
  readonly headerInset: number;
  readonly bottomInset: number;
  readonly trailingGutter: number;
  readonly selectionDisabled: boolean;
  readonly onFocus: (date: string) => void;
  readonly onSettled: (week: number, density: number) => void;
  readonly onInteraction: () => void;
  readonly onSelect: (event: CalendarEvent) => void;
}
const ignoreSource = () => undefined;
/** The native surface reports settled semantics only. Exactly one existing
 * React-owned sheet previews details; neither a native tap nor scrolling saves. */
export function ScheduleTimelineBridge(props: Props) {
  const { Host, source, snapshot } = props;
  const [owner] = useState(createScheduleTimelineAdmission);
  const [sheet, setSheet] = useState<TimelineSheet | null>(null);
  const committedSheet = useRef<{
    sheet: TimelineSheet | null;
    disabled: boolean;
  }>({
    sheet: null,
    disabled: true,
  });
  const session = useScheduleTimelineViewSession(
    props.active,
    props.routeScope,
    props,
    props.protection,
  );
  const onSourceReady = useScheduleTimelineNativeSource(
    session,
    props.onNativeSource ?? ignoreSource,
  );
  const { initialWeek, selectedEvent } = snapshot;
  const { active: phaseActive, projection } = useScheduleTimelineDisplay(
    snapshot,
    source,
    session,
  );
  useLayoutEffect(() => {
    if (!projection || !source?.current()) return undefined;
    owner.commit(projection);
    const dispose = source.subscribe(() => {
      if (!source.current()) owner.retire();
    });
    return () => {
      owner.detach(projection);
      dispose();
    };
  }, [owner, projection, source]);
  const presentation = useMemo(
    () => JSON.stringify(projection?.presentation) ?? '',
    [projection],
  );
  const current = () =>
    session?.current() === true && source?.current() === true;
  const open = useScheduleTimelineRowAdmission(
    projection,
    current,
    owner,
    props.reproveRows,
    setSheet,
  );
  const shown =
    sheet?.source === projection && session?.mounted() && source?.current()
      ? sheet
      : null;
  const selectionDisabled = props.selectionDisabled || !phaseActive;
  const item = shown?.opened.items.find(row => row.rowKey === shown.rowKey);
  useLayoutEffect(() => {
    committedSheet.current = {
      sheet: shown,
      disabled: selectionDisabled,
    };
    return () => {
      committedSheet.current = { sheet: null, disabled: true };
    };
  }, [shown, selectionDisabled]);
  const stillOpen = () =>
    shown !== null && committedSheet.current.sheet === shown;
  const close = () => {
    if (!stillOpen()) return;
    committedSheet.current = { sheet: null, disabled: true };
    setSheet(null);
  };
  return (
    <>
      <Host
        presentation={presentation}
        active={session !== null}
        sessionRevision={session?.revision ?? 0}
        initialWeek={initialWeek}
        onSourceReady={onSourceReady}
        headerInset={props.headerInset}
        bottomInset={props.bottomInset}
        trailingGutter={props.trailingGutter}
        onViewportSettled={intent => {
          if (
            session?.current() &&
            intent.sessionRevision === session.revision &&
            scheduleTimelineWeekValid(intent.week) &&
            Number.isFinite(intent.density) &&
            intent.density >= 0 &&
            intent.density <= 6
          )
            props.onSettled(intent.week, intent.density);
        }}
        onInteractionStarted={intent => {
          if (session?.current() && intent.sessionRevision === session.revision)
            props.onInteraction();
        }}
        onDayPress={intent => {
          if (
            projection &&
            current() &&
            owner.accept(projection, 'day', intent)
          )
            props.onFocus(intent.date);
        }}
        onEventPress={intent => open('event', intent)}
        onOverflowPress={intent => open('overflow', intent)}
      />
      {shown ? (
        <ScheduleEventSheet
          date={shown.opened.date}
          event={item}
          items={shown.opened.items}
          isSelected={row =>
            selectedEvent
              ? calendarEventsEqual(selectedEvent, row.event)
              : row.isNextVisit
          }
          draftActive={selectedEvent !== null}
          selectionDisabled={selectionDisabled}
          close={close}
          open={rowKey => {
            if (
              stillOpen() &&
              current() &&
              owner.isCurrent(
                shown.source,
                shown.source.presentation.revision,
              ) &&
              shown.opened.items.some(row => row.rowKey === rowKey)
            )
              setSheet({ ...shown, rowKey });
          }}
          select={event => {
            if (
              !stillOpen() ||
              !current() ||
              committedSheet.current.disabled ||
              !owner.isCurrent(
                shown.source,
                shown.source.presentation.revision,
              ) ||
              !item?.canSelect ||
              event !== item.event
            )
              return;
            close();
            props.onSelect(event);
          }}
        />
      ) : null}
    </>
  );
}
