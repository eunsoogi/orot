import { AppleFoundationModelsProvider } from '@orot/provider-apple';
import {
  providerSuccess,
  type LanguageModelRequest,
} from '@orot/model-runtime';
import {
  observePreparedMainHandoff,
  onceAncillaryRetirement,
} from '../observePreparedMainHandoff';

const request: LanguageModelRequest = {
  messages: [{ role: 'user', content: '합성 본문 요청' }],
};

function holdAvailability() {
  let enter!: () => void;
  let release!: (ready: boolean) => void;
  const entered = new Promise<void>(resolve => {
    enter = resolve;
  });
  const ready = new Promise<boolean>(resolve => {
    release = resolve;
  });
  const handoff = jest.fn();
  const response = {
    text: '합성 본문',
    finishReason: 'complete',
    toolCalls: [],
  } as const;
  const provider = new AppleFoundationModelsProvider({
    async getAvailability() {
      enter();
      return (await ready)
        ? { status: 'available' }
        : { status: 'unsupportedOS' };
    },
    async generate() {
      handoff();
      return response;
    },
    async *stream() {
      handoff();
      yield { type: 'completed', response };
    },
    cancel: jest.fn(),
  });
  return { entered, handoff, provider, release };
}

test.each([false, true])(
  'the actual local Apple adapter does not retire review at entry or failed availability (available %s)',
  async available => {
    const f = holdAvailability();
    const retire = jest.fn();
    const existing = jest.fn();
    const provider = observePreparedMainHandoff(f.provider, retire);
    const completion = provider.generate(request, {
      onTransportDispatch: existing,
    });
    try {
      await f.entered;
      expect(f.handoff).not.toHaveBeenCalled();
      expect(retire).not.toHaveBeenCalled();
      f.release(available);
      await completion;
      expect(f.handoff).toHaveBeenCalledTimes(available ? 1 : 0);
      expect(retire).toHaveBeenCalledTimes(available ? 1 : 0);
      expect(existing).toHaveBeenCalledTimes(available ? 1 : 0);
    } finally {
      f.release(false);
      await completion;
    }
  },
);

test('the actual local Apple streaming handoff is not reported before availability', async () => {
  const f = holdAvailability();
  const retire = jest.fn();
  const provider = observePreparedMainHandoff(f.provider, retire);
  const iterator = provider.stream!(request, {})[Symbol.asyncIterator]();
  const pending = iterator.next();
  try {
    await f.entered;
    expect(retire).not.toHaveBeenCalled();
    f.release(true);
    await pending;
    expect(f.handoff).toHaveBeenCalledTimes(1);
    expect(retire).toHaveBeenCalledTimes(1);
  } finally {
    f.release(false);
    await iterator.return?.();
  }
});

test.each([false, true])(
  'throwing optional retirement cannot replace the main response or the original observer error (original throws %s)',
  async originalThrows => {
    const f = holdAvailability();
    const error = new Error('Original observer contract');
    const existing = jest.fn(() => {
      if (originalThrows) throw error;
    });
    const retire = jest.fn(() => {
      throw new Error('Ancillary retirement');
    });
    const response = providerSuccess({
      text: '합성 본문',
      finishReason: 'complete' as const,
      toolCalls: [],
    });
    jest
      .spyOn(f.provider, 'generate')
      .mockImplementation(async (_, options) => {
        options?.onTransportDispatch?.();
        options?.onTransportDispatch?.();
        return response;
      });
    const provider = observePreparedMainHandoff(f.provider, retire);
    for (let i = 0; i < 2; i++) {
      const result = provider.generate(request, {
        onTransportDispatch: existing,
      });
      if (originalThrows) await expect(result).rejects.toBe(error);
      else await expect(result).resolves.toBe(response);
    }
    expect(retire).toHaveBeenCalledTimes(1);
    expect(existing).toHaveBeenCalledTimes(originalThrows ? 2 : 4);
  },
);

test('one failed preview cleanup cannot break first text forwarding or terminal settlement', () => {
  const dispose = jest.fn(() => {
    throw new Error('Ancillary retirement');
  });
  const retire = onceAncillaryRetirement(dispose);
  const forward = jest.fn();
  const settle = jest.fn();
  retire();
  forward();
  retire();
  settle();
  expect(dispose).toHaveBeenCalledTimes(1);
  expect(forward).toHaveBeenCalledTimes(1);
  expect(settle).toHaveBeenCalledTimes(1);
});
