import {
  ACCESSIBLE,
  getGenericPassword,
  resetGenericPassword,
  setGenericPassword,
} from 'react-native-keychain';
import {
  isWithdrawalUnfinished,
  type ConsentWithdrawal,
} from '../agent/execution/consentRevision';

const service = (withdrawal: ConsentWithdrawal) =>
  `com.orot.mobile.consent-withdrawal.v1.${withdrawal}`;

/**
 * One Keychain item per withdrawal, stored from its start until all of it is stored. The
 * stop in memory ends with the process, and the database may be what failed, so this item
 * keeps an earlier consent from sending after a relaunch. The owners of the settings
 * consents cannot say it: to revoke them would withdraw the consent of the other row.
 * It holds no account, secret or health data.
 */
export const withdrawalMarks = {
  async write(withdrawal: ConsentWithdrawal) {
    const stored = await setGenericPassword('consent-withdrawal', 'started', {
      service: service(withdrawal),
      accessible: ACCESSIBLE.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
    });
    if (!stored) throw new Error('Withdrawal could not be marked');
  },
  async clear(withdrawal: ConsentWithdrawal) {
    if (!(await resetGenericPassword({ service: service(withdrawal) })))
      throw new Error('Withdrawal mark could not be removed');
  },
};

/** Whether this withdrawal was started, in this process or before a relaunch, and is not
 * completely stored. A mark that cannot be read rejects: it is never an approval. */
export const withdrawalUnfinished = async (withdrawal: ConsentWithdrawal) =>
  isWithdrawalUnfinished(withdrawal) ||
  Boolean(await getGenericPassword({ service: service(withdrawal) }));
