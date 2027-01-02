import { AlbumImportOperation } from '../albumImportOperation';
import { fakeNative } from '../testSupport/dietTestSupport';
import { deferred } from '../../../test-support/deferred';

test('double cancel before a render retires exactly one native request', async () => {
  const operation = new AlbumImportOperation(jest.fn());
  const pending = deferred<string[]>();
  const cancelAlbumImport = jest.fn(async () => pending.resolve([]));
  const { native } = fakeNative({ cancelAlbumImport });
  const outcome = operation.read(native, false, () => pending.promise);
  operation.cancel();
  operation.cancel();
  expect(operation.signal.aborted).toBe(true);
  expect(cancelAlbumImport).toHaveBeenCalledTimes(1);
  expect(cancelAlbumImport).toHaveBeenCalledWith(operation.id);
  expect(await outcome).toEqual([]);
  await operation.finish();
});
