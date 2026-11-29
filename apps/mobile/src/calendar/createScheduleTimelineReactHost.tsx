import type { ComponentType } from 'react';
import {
  StyleSheet,
  type NativeSyntheticEvent,
  type ViewProps,
} from 'react-native';
import type { ScheduleTimelineHostProps } from './ScheduleTimelineBridge';

type EventProps = Pick<
  ScheduleTimelineHostProps,
  | 'onSourceReady'
  | 'onViewportSettled'
  | 'onInteractionStarted'
  | 'onDayPress'
  | 'onEventPress'
  | 'onOverflowPress'
>;
type NativeEvent<T> = T extends (event: infer Payload) => void
  ? (event: NativeSyntheticEvent<Payload>) => void
  : never;
type NativeEvents = { [Key in keyof EventProps]: NativeEvent<EventProps[Key]> };
type NativeProps = ViewProps &
  Omit<ScheduleTimelineHostProps, keyof EventProps> &
  NativeEvents;

/** Adapts exact generated events; this does not discover capability or install an unsupported host. */
export function createScheduleTimelineReactHost(
  NativeHost: ComponentType<NativeProps>,
) {
  function ScheduleTimelineReactHost({
    onSourceReady,
    onViewportSettled,
    onInteractionStarted,
    onDayPress,
    onEventPress,
    onOverflowPress,
    ...props
  }: ScheduleTimelineHostProps) {
    return (
      <NativeHost
        {...props}
        style={styles.fill}
        onSourceReady={event => onSourceReady(event.nativeEvent)}
        onViewportSettled={event => onViewportSettled(event.nativeEvent)}
        onInteractionStarted={event => onInteractionStarted(event.nativeEvent)}
        onDayPress={event => onDayPress(event.nativeEvent)}
        onEventPress={event => onEventPress(event.nativeEvent)}
        onOverflowPress={event => onOverflowPress(event.nativeEvent)}
      />
    );
  }
  return ScheduleTimelineReactHost;
}
const styles = StyleSheet.create({ fill: { flex: 1, minHeight: 0 } });
