import { useLayoutEffect, useRef, useState } from 'react';

type Dates = { start: string; end: string };
type Result = { date?: string; error?: string };

/** A native date sheet can finish during a return check. Park its choice under
 * the current list owner until that owner can query the selected range. */
export function useTimelineDates(
  dates: Dates,
  ready: boolean,
  onDatesChange: (dates: Dates) => void,
) {
  const [request, setRequest] = useState({ id: 0, date: dates.start });
  const [dateError, setDateError] = useState(false);
  const target = useRef<keyof Dates | null>(null);
  const [pending, setPending] = useState<{ key: keyof Dates; date: string }>();

  useLayoutEffect(() => {
    if (!ready || !pending) return;
    setPending(undefined);
    onDatesChange({ ...dates, [pending.key]: pending.date });
  }, [dates, onDatesChange, pending, ready]);

  return {
    request,
    dateError,
    open(key: keyof Dates) {
      if (!ready || target.current || pending) return;
      target.current = key;
      setDateError(false);
      setRequest(previous => ({ id: previous.id + 1, date: dates[key] }));
    },
    complete(result: Result) {
      const key = target.current;
      target.current = null;
      if (!key) return;
      if (result.error) setDateError(true);
      if (result.date) setPending({ key, date: result.date });
    },
  };
}
