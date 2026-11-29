import type { ChatGPTPlanNativeBridge } from '@orot/provider-openai';
import type { ReactNode } from 'react';
import type { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';

/** Seed an exact preexisting session without changing the stock composer path. */
export type DirectPhotoComposerFixtureOptions = {
  databasePath?: string;
  retainAuthoredCaption?: boolean;
  supported?: boolean;
  externalBridge?: ChatGPTPlanNativeBridge;
  hold?: boolean;
  granted?: boolean;
  holdGrant?: boolean;
  withWorkspace?: boolean;
  beforeWrite?: () => Promise<void>;
  isEntryCurrent?: () => boolean;
  ownsDraftRoute?: () => boolean;
  enableOrdinaryMemory?: boolean;
  seed?: (
    storage: ReturnType<typeof createConversationArtifactStorage>,
  ) => Promise<void>;
  entryChoices?: ReactNode;
  photoAnswer?: string;
};
