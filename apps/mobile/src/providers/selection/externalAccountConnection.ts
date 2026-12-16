import {
  nativeChatGPTSelectionServices,
  type ChatGPTSelectionServices,
} from './chatGPTServices';

/** Connection status only; opening Settings must not start login or model discovery. */
export async function readExternalChatGPTConnection(
  services: Pick<
    ChatGPTSelectionServices,
    'listAccounts'
  > = nativeChatGPTSelectionServices,
): Promise<boolean> {
  return (await services.listAccounts()).some(
    account => !account.requiresSignIn && account.hasDirectPlanAccess,
  );
}
