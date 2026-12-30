import type { runRagConversationTurn } from '../../../ragConversation/service';

type Options = Parameters<typeof runRagConversationTurn>[0];

/** The same turn, with `run` right before each model request is prepared. */
export function beforeModelRequest(
  options: Options,
  run: () => Promise<unknown>,
): Options {
  const { continuation } = options;
  if (!continuation) return options;
  const { persisted } = continuation;
  return {
    ...options,
    continuation: {
      ...continuation,
      persisted: Object.create(persisted, {
        operationJournal: {
          get() {
            const journal = persisted.operationJournal;
            return (
              journal &&
              Object.assign(Object.create(journal) as typeof journal, {
                async loadOrCreate(
                  identity: Parameters<typeof journal.loadOrCreate>[0],
                ) {
                  if (/:call-\d+$/u.test(identity.operationId)) await run();
                  return journal.loadOrCreate(identity);
                },
              })
            );
          },
        },
      }) as typeof persisted,
    },
  };
}
