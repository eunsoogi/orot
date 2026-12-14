import { useEffect, useRef } from 'react';
import {
  subscribeLocalDataClear,
  subscribeLocalSourceDeletion,
} from '../storage/localDataClearEvents';

/** Invalidate visible or pending explanations after external sources may have been removed. */
export function useTreatmentSourceInvalidation(close: () => void) {
  const selfDeleting = useRef(false);
  useEffect(() => {
    const invalidate = () => {
      if (!selfDeleting.current) close();
    };
    const unsubscribeSource = subscribeLocalSourceDeletion(invalidate);
    const unsubscribeClear = subscribeLocalDataClear(invalidate);
    return () => {
      unsubscribeSource();
      unsubscribeClear();
    };
  }, [close]);
  return async <T>(work: () => Promise<T>) => {
    selfDeleting.current = true;
    try {
      return await work();
    } finally {
      selfDeleting.current = false;
    }
  };
}
