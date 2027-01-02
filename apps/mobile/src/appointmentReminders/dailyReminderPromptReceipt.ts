import {
  ACCESSIBLE,
  getGenericPassword,
  resetGenericPassword,
  setGenericPassword,
} from '../storage/deviceKeychain';

const service = 'com.orot.mobile.daily-reminder-prompt-receipt.v1';
// The report date already requested; a later delivery for it is not fresh.
const reportService = 'com.orot.mobile.daily-reminder-prompt-report.v1';
let writer = Promise.resolve();

/** Serialize a protected high-water receipt. Historical intents never write to this service. */
export function claimDailyReminderPrompt(
  deliveredAt: string,
  reportKey?: string,
) {
  const timestamp = Date.parse(deliveredAt);
  const attempt = writer.then(async () => {
    if (!Number.isSafeInteger(timestamp) || timestamp > Date.now())
      return false;
    if (reportKey !== undefined) {
      const claimed = await getGenericPassword({ service: reportService });
      if (claimed && claimed.password === reportKey) return false;
    }
    const saved = await getGenericPassword({ service });
    if (saved) {
      const value = saved.password;
      const prior = Number(value);
      if (
        saved.username !== 'daily-reminder-prompt' ||
        !Number.isSafeInteger(prior) ||
        String(prior) !== value
      )
        throw new Error('Invalid report request receipt');
      if (timestamp <= prior) return false;
    }
    const stored = await setGenericPassword(
      'daily-reminder-prompt',
      String(timestamp),
      {
        service,
        accessible: ACCESSIBLE.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
      },
    );
    if (!stored) throw new Error('Report request receipt unavailable');
    if (
      reportKey !== undefined &&
      !(await setGenericPassword('daily-reminder-report', reportKey, {
        service: reportService,
        accessible: ACCESSIBLE.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
      }))
    )
      throw new Error('Report request receipt unavailable');
    return true;
  });
  writer = attempt.then(
    () => undefined,
    () => undefined,
  );
  return attempt;
}

/** Removes both receipts after every record is deleted: they hold a report date. */
export function forgetDailyReminderPromptReceipt() {
  const attempt = writer.then(async () => {
    await resetGenericPassword({ service });
    await resetGenericPassword({ service: reportService });
  });
  writer = attempt.catch(() => undefined);
  return attempt;
}
