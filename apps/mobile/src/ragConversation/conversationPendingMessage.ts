import type { DisplayMessage } from './ConversationMessage';

export interface ConversationPendingMessage {
  readonly sourceOwner?: import('../aiFeatures/integration/coldConversationSourceResolvers').ColdConversationSourceOwner;
  initialResponse?: DisplayMessage['initialResponse'];
  readonly previousOutputs?: readonly string[];
  readonly layoutSkeleton?: {
    readonly current: () => boolean;
    readonly layout: NonNullable<DisplayMessage['layoutSkeleton']>;
  };
  id: number;
  content: string;
  activity: string;
  withholdHealthBody?: boolean;
  deletedHealthIds?: ReadonlySet<string>;
  toolMessageId?: string;
  toolEvents?: readonly import('@orot/agent-runtime').ConversationToolEvent[];
}
