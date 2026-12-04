import type { ConversationExecutionAdapter } from '../ragConversation/conversationExecutionLease';
import type { ScheduleTimelineSourceLease } from './scheduleTimelineProjection';

export type ScheduleTimelineProtection = Pick<
  ConversationExecutionAdapter,
  'bridgeAvailable' | 'protectedDataAvailable' | 'subscribe'
>;

/** The Schedule source lease is the route's own ownership. No protection
 * sample gates the first read and no lock notification retires shown rows. */
export function useScheduleTimelineProtectedScope(
  route: ScheduleTimelineSourceLease | null,
  _injected?: ScheduleTimelineProtection | null,
): ScheduleTimelineSourceLease | null {
  return route;
}
