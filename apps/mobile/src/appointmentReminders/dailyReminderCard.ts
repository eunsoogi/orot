/** The key of a delivered daily reminder, which is also the id of its card. A
 * card keeps this id when its stored task no longer names the reminder. */
export const isDailyReminderCardId = (id: string) =>
  /^daily-reminder:\d+(\.\d+)?$/.test(id);
