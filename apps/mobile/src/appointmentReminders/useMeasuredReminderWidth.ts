import { useState } from 'react';
import type { LayoutChangeEvent } from 'react-native';

/** Ignore invalid and sub-half-point changes before recomputing reminder presentation. */
export function useMeasuredReminderWidth() {
  const [width, setWidth] = useState<number | null>(null);
  const onLayout = ({ nativeEvent: { layout } }: LayoutChangeEvent) => {
    const next = layout.width;
    if (!Number.isFinite(next) || next <= 0) return;
    setWidth(previous =>
      previous !== null && Math.abs(previous - next) < 0.5 ? previous : next,
    );
  };
  return { width, onLayout };
}
