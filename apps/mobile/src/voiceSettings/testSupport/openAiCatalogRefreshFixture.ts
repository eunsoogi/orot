import type { voiceSettingsStore } from '../voiceSettingsStore';

type Catalog = Awaited<
  ReturnType<typeof voiceSettingsStore.refreshMenuResponsesCatalog>
>;
type DiscoverModels = typeof voiceSettingsStore.discoverModels;
type Account = Pick<
  typeof voiceSettingsStore,
  | 'accountRevisionMatches'
  | 'loadMenuResponsesCatalogProof'
  | 'refreshMenuResponsesCatalog'
>;

/** Synthetic catalog data only. Never delegates to credentials, consent or transport. */
export function openAiCatalogRefreshFixture(
  account: Account,
  initial?: Catalog,
  list: jest.MockedFunction<DiscoverModels> = jest.fn<
    ReturnType<DiscoverModels>,
    Parameters<DiscoverModels>
  >(),
) {
  let latest = initial;
  jest
    .mocked(account.refreshMenuResponsesCatalog)
    .mockImplementation(async (signal, current) => {
      const result = await list(signal);
      if (
        signal.aborted ||
        !current() ||
        !account.accountRevisionMatches(result.revision)
      ) {
        throw new Error('Synthetic account catalog retired');
      }
      latest = result;
      return result;
    });
  jest
    .mocked(account.loadMenuResponsesCatalogProof)
    .mockImplementation(async revision => {
      const seen = latest;
      const current = () =>
        seen === latest && account.accountRevisionMatches(revision);
      if (!seen || seen.revision !== revision || !current()) return;
      return {
        ids: seen.ids,
        isCurrent: id => current() && seen.ids.includes(id),
        shutdownDate: id =>
          seen.shutdownDates?.find(([model]) => model === id)?.[1],
      };
    });
  return list;
}
