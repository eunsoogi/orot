import { useEffect, useRef, useState } from 'react';
import { overviewLoadingTiming } from './useOverviewLoadingDisplay';

/** Accept one press of a create action while the conversation is starting, and
 * run it once when the action can run. A known reason ends the wait without a
 * creation, and `fail` ends it after the shared At a Glance time-out, so the
 * busy look never stays. Leaving the screen or the app does not drop the press,
 * like a creation that has started; only another `subject` or an unmount does. */
export function useHeldCreatePress(input: {
  /** What the press asked for, such as the appointment or the day. */
  readonly subject: string | undefined;
  readonly ready: boolean;
  readonly blocked: boolean;
  readonly start: () => void;
  readonly fail: () => void;
}) {
  const { subject, ready, blocked } = input;
  const [press, setPress] = useState<{
    readonly subject: string | undefined;
    readonly until: number;
  }>();
  const live = useRef(input);
  live.current = input;
  const over = press !== undefined && (blocked || press.subject !== subject);
  useEffect(() => {
    if (!press) return;
    if (over || ready) {
      setPress(undefined);
      if (!over) live.current.start();
      return;
    }
    const limit = setTimeout(
      () => {
        setPress(undefined);
        live.current.fail();
      },
      Math.max(0, press.until - Date.now()),
    );
    return () => clearTimeout(limit);
  }, [over, press, ready]);
  return {
    held: press !== undefined && !over,
    hold: () =>
      setPress(
        shown =>
          shown ?? {
            subject,
            until: Date.now() + overviewLoadingTiming.timeout,
          },
      ),
  };
}
