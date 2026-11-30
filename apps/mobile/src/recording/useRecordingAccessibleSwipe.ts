import { useEffect, useState } from 'react';

/** Keep VoiceOver's reveal-then-activate flow when UIKit cannot open a swipe programmatically. */
export function useRecordingAccessibleSwipe(
  revealed: boolean,
  onRevealedChange: (open: boolean) => void,
) {
  const [requested, setRequested] = useState(false);
  useEffect(() => {
    if (!revealed) setRequested(false);
  }, [revealed]);
  return {
    fallback: requested && revealed,
    reveal: () => {
      setRequested(true);
      onRevealedChange(true);
    },
  };
}
