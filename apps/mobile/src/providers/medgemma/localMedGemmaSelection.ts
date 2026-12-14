import type { ProviderSelection } from '../selection/types';

export const LOCAL_MEDGEMMA_PROVIDER = 'medgemma-on-device';
export const LOCAL_MEDGEMMA_MODEL = 'medgemma-2-e4b-it-litert-lm';

export function isLocalMedGemmaSelection(value?: ProviderSelection | null) {
  if (value?.providerId !== LOCAL_MEDGEMMA_PROVIDER) return false;
  return value.modelId === LOCAL_MEDGEMMA_MODEL;
}
