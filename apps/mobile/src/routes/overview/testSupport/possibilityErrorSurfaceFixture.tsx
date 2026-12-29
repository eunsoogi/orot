import { useCallback, useSyncExternalStore } from 'react';
import { View as MockView } from 'react-native';
import type { NavigationRouteOwnership } from '../../../navigation/navigationRouteContracts';
import type { ConversationScreenProps } from '../../../ragConversation/ConversationScreenProps';
import type { createConversationSessions } from '../../../ragConversation/conversationSessions';
import { OverviewConversationSurface } from '../OverviewConversationSurface';
import { OverviewPossibilityArtifact } from '../OverviewPossibilityArtifact';
import { useOverviewPossibilityArtifact } from '../useOverviewPossibilityArtifact';

export type PossibilitySurfaceSend = ConversationScreenProps['onSend'];

/** Shared host mounting OverviewConversationSurface together with OverviewPossibilityArtifact. */
export function MountedPossibilitySurface({
  store,
  send,
  ownership,
  openDatabase,
  database,
  documentNotices,
}: {
  store: ReturnType<typeof createConversationSessions>;
  send: PossibilitySurfaceSend;
  ownership?: NavigationRouteOwnership;
  openDatabase: () => Promise<any>;
  database: any;
  documentNotices?: readonly string[];
}) {
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const session =
    snapshot.sessions.find(item => item.id === snapshot.activeId) ??
    snapshot.sessions[0]!;
  const isCurrent = useCallback(
    () => ownership?.isCurrent() ?? true,
    [ownership],
  );
  const isCurrentDatabase = useCallback(
    (candidate: any) => candidate === database,
    [database],
  );
  const artifact = useOverviewPossibilityArtifact({
    active: true,
    isCurrent,
    openDatabase,
    isCurrentDatabase,
    store,
    send,
    ownership,
  });
  const decoratedArtifact =
    documentNotices && artifact.state === 'ready'
      ? {
          ...artifact,
          detail: {
            ...artifact.detail,
            documentNotices,
          },
        }
      : artifact;
  return (
    <OverviewConversationSurface
      session={session}
      composer={<MockView testID="composer" />}
      mayShowReply
      onDismissFinal={messageId =>
        store.dismissOverviewPlainFinal(session.id, messageId)
      }
      onDismissError={() => store.dismissError(session.id)}
    >
      <OverviewPossibilityArtifact artifact={decoratedArtifact} />
    </OverviewConversationSurface>
  );
}

/** Synthetic optional external tool that throws to verify non-blocking fallback. */
export function failingExternalEvidenceTool() {
  return {
    id: 'external-literature-search',
    description: 'Synthetic external medical literature lookup',
    sourceKind: 'external_medical' as const,
    execution: 'external_read_only' as const,
    inputSchema: {
      type: 'object' as const,
      properties: { query: { type: 'string' as const } },
      required: ['query'],
      additionalProperties: false,
    },
    parseInput: (value: unknown) =>
      value &&
      typeof value === 'object' &&
      'query' in value &&
      typeof (value as { query: unknown }).query === 'string'
        ? { query: (value as { query: string }).query }
        : undefined,
    search: jest.fn(async () => {
      throw new Error('Synthetic external tool outage');
    }),
  };
}
