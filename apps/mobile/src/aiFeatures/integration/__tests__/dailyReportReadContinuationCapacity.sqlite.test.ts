import { appDataReads } from '../../../conversationTools/appDataReads';
import {
  atMost,
  minimum,
  run,
} from '../testSupport/dailyReportContinuationCapacityFixture';

test.each([1, 2] as const)(
  'canonical Daily retains the original evidence and reads with no fixed output or SDK window hint after %i approved reads',
  async readCount => {
    const original = await run(atMost, readCount);
    const oldAppLimit = minimum(original.calls[0]!);
    const narrowed = await run(oldAppLimit, readCount);
    expect(original.report.status).toBe('completed');
    expect(narrowed.report).toEqual(original.report);
    expect(narrowed.heads).toBe(1);
    expect(narrowed.calls).toHaveLength(readCount + 1);
    expect(narrowed.calls).toEqual(original.calls);
    expect(narrowed.wires).toEqual(original.wires);
    for (const wire of narrowed.wires) {
      expect(wire.analysisContextWindow).toBeUndefined();
      expect(wire.maxOutputTokens).toBeUndefined();
    }
    const before = original.wires[readCount]!;
    const wire = narrowed.wires[readCount]!;
    expect(wire.nativeToolCalls.at(-1)).toEqual(before.nativeToolCalls.at(-1));
    expect(wire.nativeToolResults.at(-1)).toEqual(
      before.nativeToolResults.at(-1),
    );
    expect(wire.nativeToolResults.map(result => result.result)).toEqual(
      before.nativeToolResults.map(result => result.result),
    );
    expect(wire.nativeToolResults.at(-1)?.toolCallId).toBe(
      wire.nativeToolCalls.at(-1)?.id,
    );
    if (readCount === 2) {
      expect(wire.nativeToolCalls.map(call => call.name)).toEqual([
        appDataReads.health,
        appDataReads.personal,
      ]);
      expect(wire.nativeToolResults.map(result => result.toolCallId)).toEqual(
        wire.nativeToolCalls.map(call => call.id),
      );
      expect(new Set(wire.nativeToolCalls.map(call => call.id)).size).toBe(2);
    }
  },
);

test.each([
  ['CONTEXT_LIMIT_EXCEEDED', 'budget_exceeded'],
  ['SAFETY_REFUSAL', 'provider_refused'],
] as const)(
  'typed SDK %s still stops a real authorized Daily continuation',
  async (code, failure) => {
    const original = await run(atMost, 1);
    const stopped = await run(atMost, 1, false, { index: 1, code });
    expect(stopped.report).toEqual({ status: 'failed', code: failure });
    expect(stopped.calls).toHaveLength(2);
    expect(stopped.heads).toBe(0);
    expect(stopped.wires[1]?.analysisContextWindow).toBeUndefined();
    expect(stopped.wires[1]?.maxOutputTokens).toBeUndefined();
    expect(stopped.wires[1]?.nativeToolResults.at(-1)).toEqual(
      original.wires[1]?.nativeToolResults.at(-1),
    );
  },
);

test('cannot send a compact continuation after native protection is retired', async () => {
  const original = await run(atMost, 1);
  const limit = minimum(original.calls[1]!) - 1;
  const retired = await run(limit, 1, false, undefined, true);
  expect(retired.report.status).toBe('failed');
  expect(retired.calls).toHaveLength(1);
  expect(retired.heads).toBe(0);
});
