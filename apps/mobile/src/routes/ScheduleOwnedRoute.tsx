import { useLayoutEffect, useMemo, useState, type ComponentProps } from 'react';
import { Platform, UIManager } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { eventKitCalendarBridge } from '../calendar/calendarBridge';
import NativeTimeline from '../calendar/OrotScheduleTimelineNativeComponent';
import { createScheduleTimelineReactHost } from '../calendar/createScheduleTimelineReactHost';
import type { NavigationRouteOwnership } from '../navigation/navigationRouteContracts';
import { ScheduleRoute } from './ScheduleRoute';

const Host = createScheduleTimelineReactHost(NativeTimeline);
type Props = Omit<
  ComponentProps<typeof ScheduleRoute>,
  'nativeTimelineCandidate' | 'onAppointmentsChanged'
> & {
  readonly routeOwner?: NavigationRouteOwnership;
};

function supportsOwnedNativeSchedule({
  bridge,
  calendarSync,
  routeOwner,
}: Props) {
  if (
    Platform.OS !== 'ios' ||
    !routeOwner ||
    bridge !== eventKitCalendarBridge ||
    calendarSync.access !== 'fullAccess' ||
    !calendarSync.timelineAuthority?.ownsBridge(bridge)
  )
    return false;
  try {
    return (
      typeof bridge.listScheduleEventsInRange === 'function' &&
      typeof bridge.areScheduleTimelineSourceReceiptsCurrent === 'function' &&
      UIManager.hasViewManagerConfig?.('OrotScheduleTimeline') === true
    );
  } catch {
    return false;
  }
}

/** Use the native timeline only on the supported, authorized Schedule route.
 * Newly discovered permission must not replace a mounted fallback the user may
 * already be scrolling. A definitive capability/access loss retires native. */
export function ScheduleOwnedRoute({ routeOwner, ...props }: Props) {
  const navigation = useNavigation();
  const capable = supportsOwnedNativeSchedule({ routeOwner, ...props });
  const [nativeSelected, setNativeSelected] = useState(capable);
  useLayoutEffect(() => {
    if (!capable) setNativeSelected(false);
  }, [capable]);

  const candidate = useMemo(
    () =>
      nativeSelected && capable && routeOwner
        ? {
            Host,
            routeScope: {
              // A route rendered during a native transition has no read/tap authority.
              current: () => routeOwner.isCurrent() && navigation.isFocused(),
              subscribe(listener: () => void) {
                const dropOwner = routeOwner.subscribe(listener);
                const focus = navigation.addListener('focus', listener);
                const blur = navigation.addListener('blur', listener);
                return () => {
                  dropOwner();
                  focus();
                  blur();
                };
              },
            },
          }
        : undefined,
    [capable, nativeSelected, navigation, routeOwner],
  );
  return (
    <ScheduleRoute
      {...props}
      nativeTimelineCandidate={candidate}
      onAppointmentsChanged={props.onRetry}
    />
  );
}
