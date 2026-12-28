import { act } from '@testing-library/react-native';
import { DeviceEventEmitter } from 'react-native';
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
  const undo = installNativeModule('ConversationExecutionModule', {
    async protectedDataAvailable() {
      const answer = await device.execution.protectedDataAvailable();
      await phone.answering;
      return answer;
    },
    encounterProtectedDataGeneration: device.encounterProtectedDataGeneration,
    addListener() {},
    removeListeners() {},
  });
  const { prepare } = DatabaseSync.prototype;
  const meet = {
    'a lock and its unlock'() {
      device.lock();
      display.lock();
      device.unlock();
      display.unlock();
    },
    'a departure and the return'() {
      device.leave('inactive');
      device.leave();
      device.open();
    },
  };
  const phone = {
    refusing: false,
    /** Every read fails for a reason that has nothing to do with the lock. */
    failing: false,
    reads: 0,
    /** Locks at this statement, before the app has heard of the lock. */
    lockAtRead: undefined as number | undefined,
    /** This statement fails, and the next one for each further entry. The app
     * hears that the phone was locked or left, and that this is over, before
     * the failure reaches the screen. */
    overAtRead: undefined as number | undefined,
    over: [] as (keyof typeof meet)[],
    /** Runs just before such a statement fails. */
    onOver: undefined as (() => void) | undefined,
    /** From that failure on the device does not say whether it is locked, until
     * the returned call. */
    holdAnswer() {
      let answer = () => {};
      phone.onOver = () => {
        phone.answering = new Promise(resolve => {
          answer = resolve;
        });
      };
      return () => {
        phone.onOver = phone.answering = undefined;
        answer();
      };
    },
    answering: undefined as Promise<void> | undefined,
    /** Everyone who still hears of a lock. */
    listeners: () =>
      DeviceEventEmitter.listenerCount('ConversationExecutionChanged'),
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
    const counts = !/^\s*(?:PRAGMA|BEGIN|COMMIT)/iu.test(sql);
    if (counts) phone.reads += 1;
    if (
      phone.over[0] &&
      phone.reads >= phone.overAtRead! &&
      /^\s*(?:SELECT|WITH)/iu.test(sql)
    ) {
      meet[phone.over.shift()!]();
      phone.onOver?.();
      throw new Error('Synthetic protected file.');
    }
    if (counts && phone.reads === phone.lockAtRead) {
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
