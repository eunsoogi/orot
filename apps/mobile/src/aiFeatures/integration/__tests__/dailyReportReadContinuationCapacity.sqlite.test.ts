import { fitsAnalysisContext } from '@orot/agent-runtime';
import { dailyFixtureLinkId } from '../testSupport/dailyLinkedRows';
import {
  atMost,
  minimum,
  run,
} from '../testSupport/dailyReportContinuationCapacityFixture';

test.each([1, 2] as const)(
  'admits one unchanged canonical continuation under the existing ceiling after %i approved local reads',
  async readCount => {
    const original = await run(atMost, readCount);
    const finalIndex = readCount;
    const limit = minimum(original.calls[finalIndex]!) - 1;
    expect(
      original.calls
        .slice(0, finalIndex)
        .every(offer => minimum(offer) <= limit),
    ).toBe(true);
    const narrowed = await run(limit, readCount);
    expect(narrowed.report.status).toBe('completed');
    expect(narrowed.report).toEqual(original.report);
    expect(narrowed.heads).toBe(1);
    expect(narrowed.calls).toHaveLength(readCount + 1);
    expect(narrowed.calls.slice(0, finalIndex)).toEqual(
      original.calls.slice(0, finalIndex),
    );
    const offer = narrowed.calls[finalIndex]!;
    const before = original.calls[finalIndex]!;
    expect(narrowed.offers.at(-2)).toEqual(before);
    expect(narrowed.offers.at(-1)).toEqual(offer);
    expect(fitsAnalysisContext(offer, limit, limit)).toBe(true);
    expect(fitsAnalysisContext(before, limit, limit)).toBe(false);
    expect(offer.messages.at(-1)).toEqual(before.messages.at(-1));
    expect(offer.messages.at(-2)).toEqual(before.messages.at(-2));
    expect(offer.messages.filter(message => message.role === 'user')).toEqual(
      before.messages.filter(message => message.role === 'user'),
    );
    expect({ ...offer, messages: [] }).toEqual({ ...before, messages: [] });
    const wire = narrowed.wires[finalIndex]!;
    const originalWire = original.wires[finalIndex]!;
    expect(wire.nativeToolCalls.at(-1)).toEqual(
      originalWire.nativeToolCalls.at(-1),
    );
    expect(wire.nativeToolResults.at(-1)).toEqual(
      originalWire.nativeToolResults.at(-1),
    );
    expect(wire.nativeToolResults.map(result => result.result)).toEqual(
      originalWire.nativeToolResults.map(result => result.result),
    );
    expect(
      wire.nativeToolCalls.map(({ arguments: args, name }) => ({ args, name })),
    ).toEqual(
      originalWire.nativeToolCalls.map(({ arguments: args, name }) => ({
        args,
        name,
      })),
    );
    if (readCount === 2) {
      expect(wire.nativeToolCalls[0]?.id).toBe('h0');
      expect(wire.nativeToolResults[0]?.toolCallId).toBe('h0');
      expect(wire.nativeToolCalls[1]?.id).toBe(dailyFixtureLinkId(1));
    }
  },
);

test('keeps the existing over-cap, native measurement and typed refusal boundaries', async () => {
  const original = await run(atMost, 1);
  const openingCapacity = minimum(original.calls[0]!);
  const continuationCapacity = minimum(original.calls[1]!) - 1;
  const over = await run(openingCapacity, 1);
  expect(over.report).toEqual({ status: 'failed', code: 'budget_exceeded' });
  expect(over.calls).toHaveLength(1);
  expect(over.heads).toBe(0);
  expect(over.offers).toHaveLength(3);
  expect(
    fitsAnalysisContext(over.offers[2]!, openingCapacity, openingCapacity),
  ).toBe(false);

  const native = await run(continuationCapacity, 1, true, {
    index: 1,
    code: 'CONTEXT_LIMIT_EXCEEDED',
  });
  expect(native.report).toEqual(over.report);
  expect(native.calls).toHaveLength(2);
  expect(native.heads).toBe(0);
  expect(native.offers).toHaveLength(2);
  expect(native.wires[1]?.analysisContextWindow).toBe(continuationCapacity);
  expect(native.wires[1]?.nativeToolResults.at(-1)).toEqual(
    original.wires[1]?.nativeToolResults.at(-1),
  );

  const refused = await run(continuationCapacity, 1, false, {
    index: 1,
    code: 'SAFETY_REFUSAL',
  });
  expect(refused.report).toEqual({
    status: 'failed',
    code: 'provider_refused',
  });
  expect(refused.calls).toHaveLength(2);
  expect(refused.heads).toBe(0);
  expect(refused.offers).toHaveLength(3);
});

test('cannot send a compact continuation after native protection is retired', async () => {
  const original = await run(atMost, 1);
  const limit = minimum(original.calls[1]!) - 1;
  const retired = await run(limit, 1, false, undefined, true);
  expect(retired.report.status).toBe('failed');
  expect(retired.calls).toHaveLength(1);
  expect(retired.offers).toHaveLength(1);
  expect(retired.heads).toBe(0);
});
