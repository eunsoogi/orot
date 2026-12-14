import { readProviderDiagnosticsBridge } from '../../providers/diagnostics';
import { useLayoutEffect, useMemo, useRef } from 'react';
import { AppState, type TextProps } from 'react-native';

type Row = 'ordinary' | 'workout';
type TextLayout = NonNullable<TextProps['onTextLayout']>;
function sink() {
  return readProviderDiagnosticsBridge();
}

/** First positive native text layout per focused row. A layout receipt is not a
 * pixel/viewport observation or a publication authority. */
export function useOverviewHeartFirstLayout(
  row: Row,
  focused: boolean,
  ready: boolean,
): TextLayout | undefined {
  const enabled = !!sink();
  const current = useRef<object | null>(null);
  const reported = useRef(false);
  const candidate = useMemo(() => {
    if (!enabled || !focused || !ready) return;
    const token = {};
    const onTextLayout: TextLayout = event => {
      if (
        current.current !== token ||
        reported.current ||
        AppState.currentState !== 'active' ||
        !event.nativeEvent.lines.some(line => line.width > 0 && line.height > 0)
      )
        return;
      reported.current = true;
      try {
        sink()?.report('overview_heart_first_layout', row, 'laid_out');
      } catch {
        // An optional local receipt never changes the rendered metric.
      }
    };
    return { token, onTextLayout };
  }, [enabled, focused, ready, row]);
  useLayoutEffect(() => {
    if (!focused) reported.current = false;
    current.current = candidate?.token ?? null;
    return () => {
      current.current = null;
    };
  }, [candidate, focused]);
  return candidate?.onTextLayout;
}
