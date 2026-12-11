import {
  useCallback,
  useLayoutEffect,
  useMemo,
  useState,
  type SetStateAction,
} from 'react';
import type { DietNoticeContent } from './DietNotice';
import type { DietRepository } from './dietRepository';
import { useHomeNotice } from './mealStampNotice';

/** The home notice and its actions may only belong to the mounted repository lifetime. */
export function useDietHomeNotice(repository: DietRepository, active = true) {
  const admission = useMemo(
    () => ({ repository, current: false }),
    [repository],
  );
  useLayoutEffect(() => {
    admission.current = true;
    return () => {
      admission.current = false;
    };
  }, [admission]);
  const [lastNotice, setLastNotice] = useState<{
    owner: typeof admission;
    value: DietNoticeContent | null;
  }>();
  const notice = lastNotice?.owner === admission ? lastNotice.value : null;
  const setNotice = useCallback(
    (next: SetStateAction<DietNoticeContent | null>) => {
      if (!admission.current) return;
      setLastNotice(previous =>
        admission.current
          ? {
              owner: admission,
              value:
                typeof next === 'function'
                  ? next(previous?.owner === admission ? previous.value : null)
                  : next,
            }
          : previous,
      );
    },
    [admission],
  );
  useHomeNotice(setNotice, active);
  return { admission, notice, setNotice };
}
