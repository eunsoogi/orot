type DeviceModule =
  typeof import('../storage/ordinaryConversationMemoryDeviceOwner');

export type MemorySettingsOwner = Awaited<
  ReturnType<DeviceModule['openOrdinaryConversationMemoryOwner']>
>;

/** The settings caller resolves its exact disclosed scope after route admission.
 * Do not load native storage while an unowned route is being rendered. */
export function readMemorySettingsPort(general: boolean, routine: boolean) {
  const ports =
    require('../storage/ordinaryConversationMemoryDeviceOwner') as DeviceModule;
  return general
    ? ports.authoredNoteMemoryDeviceOwner
    : routine
      ? ports.authoredRoutineMemoryDeviceOwner
      : {
          subscribe: ports.subscribeOrdinaryMemorySettings,
          openOwner: ports.openOrdinaryConversationMemoryOwner,
          readSettings: ports.readOrdinaryConversationMemorySettings,
        };
}
