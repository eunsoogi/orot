import { createConversationArtifactDiscovery } from '../src/aiFeatures/integration/conversationArtifactDiscovery';
import type { LocalEvidenceReferenceRegistry } from '../src/aiFeatures/integration/evidenceRegistry';
import { fingerprint } from '../src/aiFeatures/integration/evidenceUtils';
import { localData } from '../src/aiFeatures/integration/testSupport/featureServiceFixtures';
import type { visitHealthFixture } from '../src/agent/visitQuestions/testSupport/healthContextFixture';
import { createRecursiveArtifactChain } from '../src/storage/testSupport/generatedArtifactChain';

type Hide = (session?: string) => Promise<() => Promise<unknown>>;

/** Make the saved Visit question rest only on a synthetic previous
 * conversation turn (`parent-turn` of `parent-session`). `duringRead` runs
 * once, during the first saved read (pass the returned `duringRead` to the
 * mount as `duringEveryRead`);
 * `startHidden` hides that conversation before the app starts. */
export function savedOnPreviousConversation(
  duringRead?: (
    remove: (session?: string) => Promise<void>,
    hide: Hide,
  ) => unknown,
  startHidden = false,
) {
  let remove!: (session?: string) => Promise<void>;
  let hide!: Hide;
  let undoStart!: () => Promise<unknown>;
  let cite!: (session: string) => Promise<void>;
  let pending: (() => unknown) | undefined;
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
    // Point the question at a new turn of a new conversation `session`.
    cite = async session => {
      const generation = await conversations.currentGeneration();
      await conversations.createSession(session, generation);
      const turn = { ...parent, id: `${session}-turn`, sessionId: session };
      await conversations.append(turn);
      const stored = await conversations.read(turn.id);
      await restOn(turn.id, fingerprint(stored), 'Synthetic new question');
    };
    const restOn = async (id: string, revision: string, text?: string) => {
      const [question] = await saved.records.list('visit_question');
      await saved.records.put('visit_question', {
        ...question!,
        ...(text ? { questionText: text } : {}),
        generation: undefined,
        healthContextSources: undefined,
        evidenceSpanIds: [],
        generatedArtifactSources: [
          {
            kind: 'generated_conversation',
            type: 'conversation_turn',
            id,
            revision,
          },
        ],
      });
    };
    await restOn('parent-turn', fingerprint(parent));
    if (startHidden) undoStart = await hide();
    pending = duringRead && (() => duringRead(remove, hide));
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
            const run = artifact ? pending : undefined;
            if (run) {
              pending = undefined;
              await run();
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
    undoStart: () => undoStart(),
    cite: (session: string) => cite(session),
    /** Saved display reads no conversation turn: run the pending action as
     * the saved question list is read instead. */
    duringRead: async () => {
      const run = pending;
      pending = undefined;
      await run?.();
    },
    /** Run `action` right after the next saved read. */
    onNextRead: (action: () => unknown) => {
      pending = action;
    },
  };
}
