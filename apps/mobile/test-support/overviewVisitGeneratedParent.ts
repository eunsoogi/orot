import { createConversationArtifactDiscovery } from '../src/aiFeatures/integration/conversationArtifactDiscovery';
import type { LocalEvidenceReferenceRegistry } from '../src/aiFeatures/integration/evidenceRegistry';
import { fingerprint } from '../src/aiFeatures/integration/evidenceUtils';
import { localData } from '../src/aiFeatures/integration/featureServiceFixtures';
import type { visitHealthFixture } from '../src/agent/visitQuestions/testing/healthContextFixture';
import { createRecursiveArtifactChain } from '../src/storage/testSupport/generatedArtifactChain';

type Hide = (session?: string) => Promise<() => Promise<unknown>>;

/** Make the saved Visit question rest only on a synthetic previous
 * conversation turn (`parent-turn` of `parent-session`). `duringRead` runs
 * once, right after the saved read first reads that conversation. */
export function savedOnPreviousConversation(
  duringRead?: (
    remove: (session?: string) => Promise<void>,
    hide: Hide,
  ) => unknown,
) {
  let remove!: (session?: string) => Promise<void>;
  let hide!: Hide;
  const afterSave = async (
    saved: Awaited<ReturnType<typeof visitHealthFixture>>,
  ) => {
    const { conversations } = await createRecursiveArtifactChain(
      saved.database,
    );
    const parent = await conversations.read('parent-turn');
    if (!parent) throw new Error('Missing synthetic parent');
    // Hide (returning its undo), as the conversation list does first.
    hide = async (session = 'parent-session') => {
      const generation = await conversations.currentGeneration();
      const version = await conversations.hideSession(session, 0, generation);
      if (version === null) throw new Error('Hide failed');
      return () =>
        conversations.undoHiddenSession(session, version, generation);
    };
    // Hide, then finalize the deletion, as the conversation list does.
    remove = async (session = 'parent-session') => {
      const generation = await conversations.currentGeneration();
      const version = await conversations.hideSession(session, 0, generation);
      if (version === null) throw new Error('Hide failed');
      await conversations.finalizeHiddenSession(session, version, generation);
    };
    const [question] = await saved.records.list('visit_question');
    await saved.records.put('visit_question', {
      ...question!,
      generation: undefined,
      healthContextSources: undefined,
      evidenceSpanIds: [],
      generatedArtifactSources: [
        {
          kind: 'generated_conversation',
          type: 'conversation_turn',
          id: 'parent-turn',
          revision: fingerprint(parent),
        },
      ],
    });
    let first = true;
    const data = Object.assign(localData([]).data, {
      conversationArtifactDiscovery: async (
        registry: LocalEvidenceReferenceRegistry,
      ) => {
        const discovery = createConversationArtifactDiscovery({
          database: saved.database,
          storage: conversations,
          data,
          registry,
        });
        return {
          ...discovery,
          read: async (...args: Parameters<typeof discovery.read>) => {
            const artifact = await discovery.read(...args);
            if (first && artifact) {
              first = false;
              await duringRead?.(remove, hide);
            }
            return artifact;
          },
        };
      },
    });
    return data;
  };
  return {
    afterSave,
    remove: (session?: string) => remove(session),
    hide: (session?: string) => hide(session),
  };
}
