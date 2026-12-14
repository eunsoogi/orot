import { optionalNativeModule } from '../native/requireNativeModule';

interface ConversationStoredPhotoNativeModule {
  save?(
    reply: string,
    session: string,
    version: number,
    images: readonly string[],
  ): Promise<unknown>;
  read?(reply: string, session: string): Promise<unknown>;
  reconcile?(replies: readonly string[]): Promise<unknown>;
  discardConfirmedSource?(id: string): Promise<unknown>;
}

export type ConversationStoredPhotoFiles = Required<
  Pick<ConversationStoredPhotoNativeModule, 'save' | 'read' | 'reconcile'>
>;

export function optionalConversationStoredPhotoModule() {
  return optionalNativeModule<ConversationStoredPhotoNativeModule>(
    'ConversationStoredPhotoModule',
  );
}
