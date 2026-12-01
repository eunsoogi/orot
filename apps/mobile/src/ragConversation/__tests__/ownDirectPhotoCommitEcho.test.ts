import { createNativeProtectedDataWitness } from '../../storage/nativeProtectedData';
import { ownDirectPhotoCommitEcho } from '../ownDirectPhotoCommitEcho';

jest.mock('../../storage/nativeProtectedData');

test.each(['native receipt', 'local retirement'] as const)(
  'an already committed caption waits for %s before releasing its local echo lifetime',
  async settle => {
    const readAvailability = async () => true;
    jest.mocked(createNativeProtectedDataWitness).mockReturnValue({
      isForeground: () => true,
      readAvailability,
      confirmAvailable: readAvailability,
      subscribeToLoss: () => () => {},
    });
    const signal = new AbortController();
    const echo = ownDirectPhotoCommitEcho(() => true, signal.signal);
    let resume = () => {};
    let entered = () => {};
    const received = new Promise<void>(resolve => {
      entered = resolve;
    });
    const acknowledge = jest.fn(
      () =>
        new Promise<void>(resolve => {
          resume = resolve;
          entered();
        }),
    );
    const resolvePublish = jest.fn();
    const pending = echo
      .publish(
        acknowledge,
        () => true,
        async () => true,
      )
      .then(resolvePublish);
    await received;
    expect(resolvePublish).not.toHaveBeenCalled();
    if (settle === 'native receipt') resume();
    else signal.abort();
    await pending;
    expect(resolvePublish).toHaveBeenCalledTimes(1);
    echo.dispose();
  },
);
