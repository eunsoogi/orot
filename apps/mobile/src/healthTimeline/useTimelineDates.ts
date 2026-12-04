import { useLayoutEffect, useRef, useState } from 'react';
import { timelineRange } from './healthTimelineRecords';

type Dates = { start: string; end: string };
type Selection = { key: keyof Dates; current: () => boolean };
type Result = { date?: string; error?: string };

/** A native date sheet can finish during a return check. Park its choice under
 * the current list owner until that owner can query the selected range. */
export function useTimelineDates(
  dates: Dates,
  ready: boolean,
  onDatesChange: (dates: Dates) => void,
  captureOwner: () => () => boolean,
) {
  const [request, setRequest] = useState({ id: 0, date: dates.start });
  const [dateError, setDateError] = useState<'picker' | 'range'>();
  const target = useRef<Selection | null>(null);
  const [pending, setPending] = useState<Selection & { date: string }>();

  useLayoutEffect(() => {
    if (!ready || !pending) return;
    setPending(undefined);
    if (!pending.current()) return;
    const next = { ...dates, [pending.key]: pending.date };
    // Reject an invalid range before it can replace the list and its date owner.
    if (timelineRange(next.start, next.end)) onDatesChange(next);
    else setDateError('range');
  }, [dates, onDatesChange, pending, ready]);

  return {
    request,
    dateError,
    canOpen: ready && !pending && captureOwner()(),
    open(key: keyof Dates) {
      if (!ready || target.current || pending) return;
      const current = captureOwner();
      if (!current()) return;
      target.current = { key, current };
      setDateError(undefined);
      setRequest(previous => ({ id: previous.id + 1, date: dates[key] }));
    },
    complete(result: Result) {
      const selection = target.current;
      target.current = null;
      if (!selection?.current()) return;
      if (result.error) setDateError('picker');
      if (result.date) setPending({ ...selection, date: result.date });
    },
  };
}
