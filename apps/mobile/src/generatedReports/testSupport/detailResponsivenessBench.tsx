import { act, render, screen } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { NavigationMotionContext } from '../../navigation/NavigationMotionContext';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import {
  startedToolEvent,
  syntheticTurn,
} from '../../storage/testSupport/toolAppendAttributionFixture';
import { GeneratedReportDetailDestination } from '../GeneratedReportDetailDestination';
import { openGeneratedReportReader } from '../readers';
import { generatedReportCopy as copy } from '../text';
import {
  historicalSummaryText as original,
  standaloneHealthSummaryFixture as fixture,
} from './standaloneHealthSummaryFixture';

const round = (value: number) => Math.round(value * 10) / 10;
const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
const percentile = (values: number[], p: number) => {
  const sorted = [...values].sort((a, b) => a - b);
  return round(
    sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] ?? 0,
  );
};

/** Host-only UI responsiveness of the production saved report detail, using
 * the same sampling as the At a Glance host benchmark (#2775):
 *
 * - Event loop lag: a 1 ms timer records how late each tick fires; maximum
 *   and summed lateness approximate how long JS was blocked.
 * - Open response: an "open the report" input (mount) until the body is
 *   visible, or until it settles on unavailable, which counts as a failure.
 * - Tool-event settle: each tool event is written inside act() while the
 *   body is shown, so its duration includes every React commit and read the
 *   write triggers before the screen is stable.
 *
 * It runs on Node in Jest: relative JS work between revisions, not device
 * frame timing or native SQLCipher contention. Callers mock
 * `openGeneratedReportReader` from '../readers'. */
export async function measureDetailResponsiveness({
  tools,
  opens,
  toolEvents,
}: {
  tools: boolean;
  opens: number;
  toolEvents: number;
}) {
  const f = await fixture();
  const previous = AppState.currentState;
  AppState.currentState = 'active';
  await f.revise(85);
  jest.mocked(openGeneratedReportReader).mockResolvedValue(f.reader);
  const conversation = createConversationArtifactStorage(f.protectedDatabase);
  await conversation.createSession(
    syntheticTurn.sessionId,
    await conversation.currentGeneration(),
  );
  let order = 0;
  const toolEvent = () =>
    conversation.appendToolEvent({
      ...syntheticTurn,
      event: { ...startedToolEvent, callId: `call-${++order}`, order },
    });
  const lateness: number[] = [];
  let stopped = false;
  let last = performance.now();
  const tick = () => {
    if (stopped) return;
    const now = performance.now();
    lateness.push(Math.max(0, now - last - 1));
    last = now;
    setTimeout(tick, 1);
  };
  setTimeout(tick, 1);
  const scene = (
    <NavigationMotionContext.Provider value>
      <GeneratedReportDetailDestination active row={f.row} />
    </NavigationMotionContext.Provider>
  );
  const open: number[] = [];
  let openFailures = 0;
  const settle: number[] = [];
  let hiddenAfterToolEvent = 0;
  try {
    for (let index = 0; index < opens; index++) {
      const started = performance.now();
      const ui = await render(scene);
      let shown = false;
      try {
        // A concurrent tool event lands while this report is opening.
        if (tools) await act(toolEvent);
        shown = Boolean(
          await screen
            .findByText(original, {}, { timeout: 1500, interval: 5 })
            .catch(() => null),
        );
      } finally {
        open.push(performance.now() - started);
        if (!shown || screen.queryByText(copy.unavailable)) openFailures++;
        await ui.unmount();
      }
    }
    if (tools) {
      const ui = await render(scene);
      try {
        await screen.findByText(original);
        for (let index = 0; index < toolEvents; index++) {
          const started = performance.now();
          await act(toolEvent);
          settle.push(performance.now() - started);
          if (!screen.queryByText(original)) hiddenAfterToolEvent++;
        }
      } finally {
        await ui.unmount();
      }
    }
  } finally {
    stopped = true;
    AppState.currentState = previous;
    f.close();
  }
  return {
    tools,
    toolEvents: order,
    lagSamples: lateness.length,
    lagMaxMs: round(Math.max(0, ...lateness)),
    lagSumMs: round(sum(lateness)),
    opens,
    openFailures,
    openP50Ms: percentile(open, 0.5),
    openMaxMs: round(Math.max(0, ...open)),
    settleMaxMs: round(Math.max(0, ...settle)),
    settleSumMs: round(sum(settle)),
    hiddenAfterToolEvent,
  };
}
