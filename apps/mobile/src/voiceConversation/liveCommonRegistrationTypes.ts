import type { JsonObject } from '@orot/model-runtime';
import type { LiveCommonPolicy } from './liveConversationReadCatalog';

/** Native witness and JS registration shared by the Live common tools. */
export type LiveCommonWitness = Readonly<{
  /** The native consent marker's policy; it selects the registered catalog. */
  policy: LiveCommonPolicy;
  backendModel: string;
  credentialEpoch: string;
  grantID: string;
  generation: string;
  voiceGeneration: string;
}>;
export type LiveCommonRegistration = LiveCommonWitness &
  Readonly<{
    providerId: 'openai-live-responses';
    recipient: 'OpenAI Responses (Live)';
    manifestRevision:
      | 'canonical-health-context-v3'
      | 'canonical-conversation-reads-v4'
      | 'canonical-conversation-search-v5';
    tools: readonly {
      name: string;
      description: string;
      parameters: JsonObject;
    }[];
  }>;
