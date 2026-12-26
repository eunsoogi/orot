import { act } from '@testing-library/react-native';
import { captureDisplayTransitions } from '../../../../test-support/displayTransitions';
import { installNativeModule } from '../../../../test-support/installNativeModule';
import { departingApp } from '../../../ragConversation/testSupport/departingApp';

type Prepare = (this: unknown, sql: string) => unknown;
const { DatabaseSync } = require('node:sqlite') as {
  DatabaseSync: { prototype: { prepare: Prepare } };
};

/** A synthetic iPhone that counts every statement of the database. Both answers
 * about the lock and its event change together. With `refusing` the locked
 * database gives an error, as a protected file can. */
export function lockedPhone() {
  const display = captureDisplayTransitions();
  const device = departingApp(display.move);
  const { protectedDataAvailable } = device.execution;
  const undo = installNativeModule('ConversationExecutionModule', {
    protectedDataAvailable,
    encounterProtectedDataGeneration: device.encounterProtectedDataGeneration,
    addListener() {},
    removeListeners() {},
  });
  const { prepare } = DatabaseSync.prototype;
  const phone = {
    refusing: false,
    /** Every read fails for a reason that has nothing to do with the lock. */
    failing: false,
    reads: 0,
    /** Locks at this statement, before the app has heard of the lock. */
    lockAtRead: undefined as number | undefined,
    /** The person locks the phone and is back in the app before the unlock. */
    async lock() {
      await act(async () => {
        device.leave('inactive');
        device.leave();
        device.lock();
        locked = true;
        display.lock();
      });
      await act(async () => device.open());
    },
    /** The person leaves the unlocked app and comes back. */
    async comeBack() {
      await act(async () => {
        device.leave('inactive');
        device.leave();
      });
      await act(async () => device.open());
    },
    unlock: () =>
      act(async () => {
        locked = false;
        device.unlock();
        display.unlock();
        device.open();
      }),
    restore() {
      DatabaseSync.prototype.prepare = prepare;
      undo();
      display.restore();
    },
  };
  let locked = false;
  DatabaseSync.prototype.prepare = function (sql) {
    if (
      !/^\s*(?:PRAGMA|BEGIN|COMMIT)/iu.test(sql) &&
      ++phone.reads === phone.lockAtRead
    ) {
      phone.lockAtRead = undefined;
      locked = true;
      device.lock();
    }
    if (phone.refusing && locked) throw new Error('Synthetic protected file.');
    if (phone.failing) throw new Error('Synthetic failed read.');
    return prepare.call(this, sql);
  };
  return phone;
}
export type LockedPhone = ReturnType<typeof lockedPhone>;
