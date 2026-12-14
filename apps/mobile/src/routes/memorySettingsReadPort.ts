import type { DeviceMemoryEnrollmentScope } from '../storage/ordinaryConversationMemoryEnrollment';

type DeviceModule =
  typeof import('../storage/ordinaryConversationMemoryDeviceOwner');

export type MemorySettingsOwner = Awaited<
  ReturnType<DeviceModule['openOrdinaryConversationMemoryOwner']>
>;

/** The settings caller resolves its exact disclosed scope after route admission.
 * Do not load native storage while an unowned route is being rendered. */
export function readMemorySettingsPort(scope: DeviceMemoryEnrollmentScope) {
  const ports =
    require('../storage/ordinaryConversationMemoryDeviceOwner') as DeviceModule;
  if (scope === 'visit-questions-link')
    return ports.visitQuestionsLinkMemoryDeviceOwner;
  if (scope === 'authored-note') return ports.authoredNoteMemoryDeviceOwner;
  if (scope === 'authored-routine')
    return ports.authoredRoutineMemoryDeviceOwner;
  return {
    subscribe: ports.subscribeOrdinaryMemorySettings,
    openOwner: ports.openOrdinaryConversationMemoryOwner,
    readSettings: ports.readOrdinaryConversationMemorySettings,
  };
}
