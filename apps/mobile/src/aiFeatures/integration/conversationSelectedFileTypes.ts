import type { EvidenceReference } from '@orot/agent-runtime';

/** What the composer shows before one selected file is sent. */
export type ConversationSelectedFileDecision = Readonly<{
  providerName: string;
  modelName: string;
  recipient: string;
  mediaType: 'application/pdf' | 'text/plain';
  byteCount: number;
  includesPrompt: boolean;
  transfer: 'document';
}>;

export type ConversationSelectedFileOutcome =
  | {
      readonly status: 'answer';
      readonly text: string;
      /** Sources a tool returned; absent for a turn without tool results. */
      readonly citations?: readonly EvidenceReference[];
      readonly mediaSources?: import('./conversationMediaToolSource').MediaSources;
      readonly mediaConsentCurrent?: () => boolean;
    }
  | {
      readonly status:
        | 'unsupported_model'
        | 'unsupported_format'
        | 'size_exceeded'
        | 'refused'
        | 'route_changed'
        | 'cancelled'
        | 'unavailable';
    };
