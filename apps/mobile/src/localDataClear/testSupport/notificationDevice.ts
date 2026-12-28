import { installNativeModule } from '../../../test-support/installNativeModule';
import type { ClearedNotice } from '../clearMarker';

/** What iOS holds for the app's notifications. `failing` kinds cannot be
 * cancelled for now. */
export function installNotificationDevice() {
  const failing = new Set<ClearedNotice>();
  const device = {
    scheduled: null as unknown,
    selection: null as unknown,
    replies: [] as string[],
    failing,
    replace: jest.fn(async (value: unknown) => {
      if (failing.has('visit')) throw new Error('Synthetic visit failure.');
      device.scheduled = value;
    }),
    removeReplies: jest.fn(async () => {
      if (failing.has('reply')) throw new Error('Synthetic reply failure.');
      device.replies = [];
    }),
    readSelection: jest.fn(async (): Promise<unknown> => device.selection),
    writeSelection: jest.fn(async (value: unknown) => {
      device.selection = value;
    }),
    authorizationStatus: jest.fn(async () => 'authorized'),
    saveDaily: jest.fn(),
  };
  const undo = [
    installNativeModule('AppointmentReminderModule', {
      addListener: jest.fn(),
      removeListeners: jest.fn(),
      consumeTarget: async () => null,
      consumeDailyTarget: async () => null,
      authorizationStatus: device.authorizationStatus,
      readSelection: device.readSelection,
      writeSelection: device.writeSelection,
      replace: device.replace,
      saveDaily: device.saveDaily,
    }),
    installNativeModule('ReplyNotificationModule', {
      consumeTarget: async () => null,
      removeAll: device.removeReplies,
    }),
  ];
  return { device, uninstall: () => undo.forEach(restore => restore()) };
}
