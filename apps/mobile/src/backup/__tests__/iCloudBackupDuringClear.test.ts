import { deferred } from '../../../test-support/deferred';
import { whileClearingLocalData } from '../../localDataClear/localDataClearActivity';
import {
  flush,
  holdConditions,
  setup,
} from '../testSupport/iCloudBackupControllerTestSupport';

test('no backup starts while all data is deleted, and the next trigger does', async () => {
  const { controller, run } = setup();
  await controller.start();
  await whileClearingLocalData(async () => {
    await controller.leave();
    await controller.dailyTask();
    await controller.foreground();
    await controller.backUpNow({ allowsCellularAccess: false });
  });
  expect(run).not.toHaveBeenCalled();
  await controller.leave();
  expect(run).toHaveBeenCalledTimes(1);
});

test('a backup that was still being decided does not start during a deletion', async () => {
  const { controller, module, run } = setup();
  await controller.start();
  const answer = holdConditions(module);
  const leaving = controller.leave();
  await flush();
  expect(module.conditions).toHaveBeenCalled();
  const finish = deferred();
  const clearing = whileClearingLocalData(() => finish.promise);
  answer('wifi');
  await leaving;
  expect(run).not.toHaveBeenCalled();
  finish.resolve();
  await clearing;
});
