import type { ProviderMarkSource } from '../apiKey/apiKeyCardProvider';
import { ProviderMark } from './ProviderMark';

/** Official OpenAI artwork; see ./assets for source and trademark notes. */
export const openAIMark: ProviderMarkSource = {
  light: require('./assets/OpenAI-black-monoblossom.png'),
  dark: require('./assets/OpenAI-white-monoblossom.png'),
};

export function OpenAIProviderMark() {
  return <ProviderMark mark={openAIMark} />;
}
