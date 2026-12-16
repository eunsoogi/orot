import * as diagnostics from '../../../providers/diagnostics';
import { dailyScopedReadDispatch } from '../dailyScopedReadDispatch';

afterEach(() => jest.restoreAllMocks());

test.each(['getter', 'proxy', 'sink'] as const)(
  'retains the original exception and one dispatch/reproof despite %s',
  async failure => {
    const getter = jest.fn(() => {
      throw new Error('secret diagnostic error');
    });
    const rejection =
      failure === 'proxy'
        ? new Proxy(new Error('original'), { getOwnPropertyDescriptor: getter })
        : Object.defineProperty(new Error('original'), 'code', { get: getter });
    const sink = jest
      .spyOn(diagnostics, 'providerDiagnostic')
      .mockImplementation(() => {
        if (failure === 'sink') throw new Error('sink exception');
      });
    const reprove = jest.fn(async () => true);
    const request = {
      messages: [{ role: 'user' as const, content: 'synthetic input' }],
    };
    const native = jest.fn(
      async (_wire, _signal, fence: () => Promise<boolean>) => {
        expect(await fence()).toBe(true);
        throw rejection;
      },
    );
    const owns = jest.fn(() => true);
    const admit = jest.fn();
    const run = dailyScopedReadDispatch(owns, admit, native);
    await run(request, new AbortController().signal, reprove).then(
      () => {
        throw new Error('Expected the original rejection');
      },
      error => expect(error === rejection).toBe(true),
    );
    expect(native).toHaveBeenCalledTimes(1);
    expect(native.mock.calls[0]?.[0]).toBe(request);
    expect(admit).toHaveBeenCalledTimes(1);
    expect(reprove).toHaveBeenCalledTimes(1);
    expect(owns).toHaveBeenCalledTimes(3);
    expect(getter).toHaveBeenCalledTimes(failure === 'proxy' ? 1 : 0);
    expect(sink.mock.calls.at(-1)).toEqual([
      'daily_report',
      'daily_report_data_tool_provider',
      'failed',
    ]);
    expect(JSON.stringify(sink.mock.calls)).not.toContain('synthetic input');
  },
);
