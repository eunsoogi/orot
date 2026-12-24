import { connectResponsesAccount } from '../../../providers/openAiResponses/testSupport/connectedResponsesAccount';
import { selectedTextProvider } from '../../../providers/testSupport/selectedTextProvider';
import { classifyHealthSummaryMemory } from '../classifyHealthSummaryMemory';
import { createReportModel, reportRoutes } from '../testSupport/reportRoutes';
import {
  throughSilence,
  useVirtualTime,
  type SilentPoint,
} from '../testSupport/silentReply';

connectResponsesAccount();
beforeEach(() => useVirtualTime());
afterEach(() => jest.useRealTimers());

async function classify(
  route: (typeof reportRoutes)[number],
  silent: SilentPoint,
) {
  const model = await createReportModel(
    route,
    () => ({
      id: 'classify',
      name: 'classify-memory-request',
      arguments: { intent: 'section' },
    }),
    silent,
  );
  const control = new AbortController();
  const work = classifyHealthSummaryMemory({
    question: '방금 요약한 건강 정보에서 기억할 만한 걸 기억해줘',
    selected: selectedTextProvider(model.provider, model.remote, model.modelId),
    current: () => true,
    confirm: async () => true,
    signal: control.signal,
    consent: { authorize: async () => 'authorized' },
  });
  return { work, control, model };
}

test.each(reportRoutes)(
  '%s still recognizes a request to remember a part after ten silent minutes',
  async route => {
    const { work, model } = await classify(route, 'first');
    expect(await throughSilence(work)).toBe('section');
    expect(model.bodies).toHaveLength(1);
    // Nobody answers this call, so its native producer ends with the step.
    expect(model.pendingCalls()).toBe(0);
  },
);

test.each(reportRoutes)(
  '%s keeps waiting for a day, and Stop ends it at once',
  async route => {
    const { work, control, model } = await classify(route, 'never');
    let settled = false;
    const observed = work.then(() => {
      settled = true;
    });
    for (let step = 0; step < 100; step += 1) {
      await new Promise<void>(resolve => {
        setImmediate(resolve);
      });
      await jest.advanceTimersByTimeAsync(864_000);
    }
    expect(settled).toBe(false);
    const cancelled = model.cancelled();
    control.abort();
    expect(await work).toBeUndefined();
    await observed;
    expect(model.cancelled()).toBeGreaterThan(cancelled);
    expect(model.bodies).toHaveLength(1);
  },
);
