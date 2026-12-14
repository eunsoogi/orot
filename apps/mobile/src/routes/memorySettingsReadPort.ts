import type { createOrdinaryConversationMemoryOwner } from '../storage/ordinaryConversationMemoryAuthority';
import type { DeviceMemoryEnrollmentScope } from '../storage/ordinaryConversationMemoryEnrollment';

type DeviceModule =
  typeof import('../storage/ordinaryConversationMemoryDeviceOwner');

export type MemorySettingsOwner = ReturnType<
  typeof createOrdinaryConversationMemoryOwner<DeviceMemoryEnrollmentScope>
>;

export type MemorySettingsPort = {
  readonly subscribe?: (listener: () => void) => () => void;
  readonly openOwner: () => Promise<MemorySettingsOwner>;
  readonly readSettings: (
    owner: MemorySettingsOwner,
  ) => Promise<'on' | 'off' | 'unavailable'>;
};

/** The settings caller resolves its exact disclosed scope after route admission.
 * Do not load native storage while an unowned route is being rendered. */
export function readMemorySettingsPort(
  scope: DeviceMemoryEnrollmentScope,
): MemorySettingsPort {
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
