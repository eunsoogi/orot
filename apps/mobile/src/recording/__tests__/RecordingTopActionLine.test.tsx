import '../../../test-support/mocks/safeArea';
import type { ComponentProps } from 'react';
import { overlaps } from '../../layout/testSupport/measuredLayout';
import {
  mountTopActionShell,
  topActionWindows,
  type TopActionScale,
  type TopActionWindow,
} from '../../navigation/testSupport/topActionShell';
import RecordingControls from '../RecordingControls';
import { completed } from '../recordingScreenSupport';

type Props = ComponentProps<typeof RecordingControls>;
const none = jest.fn();
const idle: Props = {
  onBack: none,
  onOpenSavedRecordings: none,
  stateReady: true,
  status: 'idle',
  durationMs: 0,
  amplitude: 0,
  consentAcknowledged: true,
  onToggleConsent: none,
  busy: false,
  onStart: none,
  onPause: none,
  onResume: none,
  onStop: async () => undefined,
  lastRecording: null,
  sourceSaved: false,
  onRetrySourceSave: none,
  error: '',
  syntheticProbeAvailable: false,
  syntheticProbeReady: false,
  onPrepareSyntheticProbe: none,
  onPrepareSyntheticStartFailure: none,
  onSendInterruption: none,
  probeError: '',
};
const states: Record<string, Partial<Props>> = {
  idle: {},
  finished: {
    status: 'completed',
    durationMs: 12_500,
    lastRecording: completed,
    sourceSaved: true,
  },
};

afterEach(() => {
  jest.restoreAllMocks();
});

test.each(
  Object.keys(states).flatMap(state =>
    (Object.keys(topActionWindows) as TopActionWindow[]).flatMap(on =>
      ([1, 0.823, 3.571] as const).map(
        scale =>
          [state, on, scale] as [string, TopActionWindow, TopActionScale],
      ),
    ),
  ),
)(
  'the %s recording on %s, text %s: the title is on the line of the buttons and scrolls under them',
  async (state, on, fontScale) => {
    const { layout, safe, width } = await mountTopActionShell({
      on,
      fontScale,
      settings: false,
      titleID: 'recording-title',
      ownScroll: true,
      children: <RecordingControls {...idle} {...states[state]} />,
    });
    const nodes = layout();
    const inRow = ({ parents }: (typeof nodes)[number]) =>
      parents.at(-1)?.testID === 'navigation-floating-actions';
    const buttons = nodes.filter(inRow);
    expect(buttons.map(({ x }) => x)).toEqual([width - 64]);
    const [button] = buttons;
    const title = nodes.find(({ testID }) => testID === 'recording-title')!;
    const { drawn } = title;
    expect(drawn!.y + drawn!.lineHeight / 2).toBeCloseTo(button!.y + 22, 0);
    for (const node of nodes)
      if (!inRow(node) && (node.text || node.button))
        expect([
          node.text ?? node.testID,
          overlaps(node.drawn ?? node, button!),
        ]).toEqual([node.text ?? node.testID, false]);
    if (state !== 'finished') return;
    // No strip: what scrolls here is visible from the safe top, beside the button.
    const stage = title.parents.find(({ scrolls }) => scrolls)!;
    expect(stage.testID).toBe('recording-result-stage');
    expect(stage.y).toBe(safe.top);
    expect(stage.x).toBeLessThanOrEqual(12);
    expect(stage.x + stage.width).toBeGreaterThanOrEqual(width - 12);
  },
);
