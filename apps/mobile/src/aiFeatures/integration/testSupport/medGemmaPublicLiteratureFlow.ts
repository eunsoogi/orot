import {
  LOCAL_MEDGEMMA_MODEL,
  LOCAL_MEDGEMMA_PROVIDER,
} from '../../../providers/medgemma/localMedGemmaSelection';
import type { LocalMedGemmaPublicLiteratureSession } from '../../../providers/medgemma/selectedLocalMedGemmaPublicLiterature';
import type { ProviderSelectionStore } from '../../../providers/selection/types';
import type { OwnedMedGemmaMedicalSearch } from '../../../agent/execution/ownedMedGemmaMedicalConsent';
import { resolveSelectedAiProvider } from '../provider';
import { publication } from './medGemmaPublicLiteratureCitation';

export const selection = {
  providerId: LOCAL_MEDGEMMA_PROVIDER,
  modelId: LOCAL_MEDGEMMA_MODEL,
};
export const call = {
  id: 'synthetic-pmc-call',
  name: 'europe-pmc-publication-search',
  arguments: { topics: ['sleep'] },
};

export function fixture() {
  let current = true;
  const listeners = new Set<() => void>();
  const invalidate = () => {
    current = false;
    listeners.forEach(listener => listener());
  };
  const start = jest.fn<
    ReturnType<LocalMedGemmaPublicLiteratureSession['start']>,
    Parameters<LocalMedGemmaPublicLiteratureSession['start']>
  >(async () => ({ status: 'pending', call }));
  const resume = jest.fn<
    ReturnType<LocalMedGemmaPublicLiteratureSession['resume']>,
    Parameters<LocalMedGemmaPublicLiteratureSession['resume']>
  >();
  const search = jest.fn(async (_query: string) => ({
    status: 'available' as const,
    publications: [publication],
  }));
  const authorize = jest.fn(
    async (): Promise<'authorized' | 'denied'> => 'authorized',
  );
  const retire = jest.fn();
  let received = '';
  const publish = jest.fn<
    ReturnType<
      NonNullable<OwnedMedGemmaMedicalSearch['publishNativePublicResult']>
    >,
    Parameters<
      NonNullable<OwnedMedGemmaMedicalSearch['publishNativePublicResult']>
    >
  >(offer => {
    received = offer.take() ?? '';
    return Boolean(received);
  });
  const session: LocalMedGemmaPublicLiteratureSession = {
    selection,
    current: () => current,
    medicalSearchOwner: {
      publishNativePublicResult: publish,
      owns: () => current,
      subscribeInvalidation(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    start,
    resume,
    retire,
  };
  const admit = jest.fn(async () => session);
  const selectionStore: ProviderSelectionStore = {
    load: async () => selection,
    clear: jest.fn(),
    save: jest.fn(),
  };
  const loadAppleOption = jest.fn();
  async function resolve(scope?: 'conversation') {
    return resolveSelectedAiProvider(
      {
        selectionStore,
        localMedGemmaPublicLiterature: { admit },
        loadAppleOption,
      },
      undefined,
      scope,
    );
  }
  return {
    resolve,
    admit,
    loadAppleOption,
    publish,
    current: () => current,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    received: () => received,
    start,
    resume,
    invalidate,
    retire,
    search,
    authorize,
  };
}
