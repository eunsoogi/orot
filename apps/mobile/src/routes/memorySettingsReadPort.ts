/** Which memory switch of the settings screen this is. */
export type MemorySettingsScope = 'conversation' | 'visit-questions-link';

export type MemorySettingsOwner = {
  enable(current?: () => boolean): Promise<boolean>;
  revoke(): Promise<boolean>;
};

/** The two reads are methods, so each owner's own port fits this shape: an owner
 * is only ever handed back to the port that opened it. */
export interface MemorySettingsPort {
  subscribe?(listener: () => void): () => void;
  openOwner(): Promise<MemorySettingsOwner>;
  readSettings(
    owner: MemorySettingsOwner,
  ): Promise<'on' | 'off' | 'unavailable'>;
}

/** The settings caller resolves its exact switch after route admission. Do not
 * load native storage while an unowned route is being rendered. */
export function readMemorySettingsPort(
  scope: MemorySettingsScope,
): MemorySettingsPort {
  return scope === 'conversation'
    ? (
        require('../storage/conversationMemorySwitch') as typeof import('../storage/conversationMemorySwitch')
      ).conversationMemorySwitchOwner
    : (
        require('../storage/ordinaryConversationMemoryDeviceOwner') as typeof import('../storage/ordinaryConversationMemoryDeviceOwner')
      ).visitQuestionsLinkMemoryDeviceOwner;
}
