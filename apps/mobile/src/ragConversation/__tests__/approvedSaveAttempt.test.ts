import { carryOutApprovedSave } from '../carryOutApprovedSave';
import { UnwrittenSaveError } from '../../storage/unwrittenSave';
import { departingApp } from '../testSupport/departingApp';

describe('what one attempt proves', () => {
  const lost = new Error('lost acknowledgement');
  const attempt = (
    input: Partial<Parameters<typeof carryOutApprovedSave<string>>[0]>,
  ) =>
    carryOutApprovedSave<string>({
      signal: new AbortController().signal,
      sameOwner: () => true,
      write: async () => 'entry-1',
      readback: async () => undefined,
      ...input,
    });

  it.each([
    ['answers that nothing was written', async () => undefined],
    [
      'stops before its commit',
      async () => {
        throw new UnwrittenSaveError('changed');
      },
    ],
  ])('is a refusal when the writer %s', async (_name, write) => {
    const { execution } = departingApp();
    const readback = jest.fn(async () => undefined);
    for (const host of [{ execution }, {}])
      await expect(attempt({ ...host, write, readback })).resolves.toEqual({
        status: 'refused',
      });
    expect(readback).not.toHaveBeenCalled();
  });

  it('reads the stored entry after an error, without leaving and without a second write', async () => {
    const { execution } = departingApp();
    for (const stored of [true, false]) {
      const write = jest.fn().mockRejectedValue(lost);
      await expect(
        attempt({
          execution,
          write,
          readback: async () => (stored ? 'entry-1' : undefined),
        }),
      ).resolves.toEqual(
        stored
          ? { status: 'committed', value: 'entry-1' }
          : { status: 'failed', error: lost },
      );
      expect(write).toHaveBeenCalledTimes(1);
    }
  });

  it('keeps the error of a host that cannot hold a save, such as a Live call', async () => {
    const readback = jest.fn(async () => 'entry-1');
    const write = jest.fn().mockRejectedValue(lost);
    await expect(attempt({ write, readback })).resolves.toEqual({
      status: 'failed',
      error: lost,
    });
    expect(write).toHaveBeenCalledTimes(1);
    expect(readback).not.toHaveBeenCalled();
  });

  it('asks for execution time again when the save is done, also after leaving during the renewal', async () => {
    const app = departingApp();
    let held = true;
    let renewals = 0;
    const outcome = await attempt({
      execution: app.execution,
      readback: async () => 'entry-1',
      lease: {
        release: () => {
          held = false;
        },
        async renew() {
          renewals += 1;
          held = true;
          if (renewals > 1) return true;
          app.leave();
          Promise.resolve().then(() => app.comeBack());
          return false;
        },
      },
    });
    expect(outcome).toEqual({ status: 'committed', value: 'entry-1' });
    expect({ held, renewals }).toEqual({ held: true, renewals: 2 });
  });

  it('is still written once when the person leaves again while iOS answers', async () => {
    const app = departingApp();
    app.leave();
    let renewals = 0;
    const write = jest.fn(async () => 'entry-1');
    const pending = attempt({
      execution: app.execution,
      write,
      readback: async () => 'entry-1',
      lease: {
        release() {},
        async renew() {
          renewals += 1;
          if (renewals > 1) return true;
          app.leave();
          Promise.resolve().then(() => app.comeBack());
          return false;
        },
      },
    });
    app.comeBack();
    await expect(pending).resolves.toMatchObject({ status: 'committed' });
    expect(write).toHaveBeenCalledTimes(1);
  });
});
