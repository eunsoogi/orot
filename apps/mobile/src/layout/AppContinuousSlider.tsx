import type { ViewProps } from 'react-native';
import { NativeAppSlider } from './NativeAppSlider';
import { AppText } from './AppText';
import { AppSliderSurface } from './AppSliderSurface';
import { formatNumber } from '../i18n';

interface Props extends ViewProps {
  readonly label: string;
  readonly minimum: number;
  readonly maximum: number;
  readonly steps: number;
  readonly value: number;
  readonly onChange: (value: number) => void;
}

/** Continuous discrete range, with a single adjustable accessibility owner. */
export function AppContinuousSlider({
  label,
  minimum,
  maximum,
  steps,
  value,
  onChange,
  ...props
}: Props) {
  if (!NativeAppSlider) return <AppText>{value}</AppText>;
  const step = (maximum - minimum) / steps;
  return (
    <AppSliderSurface
      {...props}
      accessibilityLabel={label}
      // Announce the actual domain value, not the platform's offset-free ratio.
      accessibilityValue={{
        min: minimum,
        max: maximum,
        now: value,
        text: formatNumber(value, { maximumSignificantDigits: 21 }),
      }}
      onAccessibilityAction={event => {
        const action = event.nativeEvent.actionName;
        if (action !== 'increment' && action !== 'decrement') return;
        const current = Math.round((value - minimum) / step);
        const next = Math.max(
          0,
          Math.min(steps, current + (action === 'increment' ? 1 : -1)),
        );
        onChange(minimum + ((maximum - minimum) * next) / steps);
      }}
      range={{
        minimum,
        maximum,
        step,
        value,
        onRangeChange: event => onChange(event.nativeEvent.position),
      }}
    />
  );
}
