import * as keychain from '../../../storage/deviceKeychain';
import * as credentials from '../../../providers/chatGPTConsentIdentity';

type Row = Readonly<{ slug: string; displayName: string }>;
export const syntheticPlanEpoch = 'synthetic-catalog-epoch';

/** Emulates a previous explicit native Settings refresh, never a live grant. */
export function syntheticPlanCatalog(
  account: string,
  rows: () => readonly Row[] | Promise<readonly Row[]>,
  epoch = syntheticPlanEpoch,
) {
  const read = jest.spyOn(keychain, 'getGenericPassword');
  const original = read.getMockImplementation();
  return read.mockImplementation(async options => {
    const service = options?.service ?? '';
    if (service !== `com.orot.mobile.chatgpt-visible-models.v1.${account}`)
      return (await original?.(options)) ?? false;
    return {
      service,
      storage: 'keychain' as const,
      username: 'chatgpt-visible-models',
      password: JSON.stringify({
        version: 1,
        account,
        epoch,
        rows: await rows(),
      }),
    } as Awaited<ReturnType<typeof keychain.getGenericPassword>>;
  });
}

/** A synthetic epoch whose authority ends on the real mutation event. */
export function syntheticPlanCredential(epoch = syntheticPlanEpoch) {
  return jest
    .spyOn(credentials, 'readChatGPTConsentCredential')
    .mockImplementation(async () => {
      const current = credentials.chatGPTCredentialMutation.capture();
      return (
        current && {
          epoch,
          isCurrent: current,
          subscribe: credentials.chatGPTCredentialMutation.subscribe,
        }
      );
    });
}
