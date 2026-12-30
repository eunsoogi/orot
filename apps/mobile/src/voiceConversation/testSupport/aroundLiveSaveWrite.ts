import type { StoredSaveOriginal } from '../../storage/testSupport/storedSaveOriginals';
import type { GeneratedSaveToolId } from '../../conversationTools/generatedSaveDeclarations';

export type WriteMoment = 'before the commit' | 'after the commit';

/** Interrupt one real write right before it starts or right after it stored. */
export const interruptWrite =
  <Input extends unknown[], Result>(
    write: (...input: Input) => Promise<Result>,
    moment: WriteMoment,
    interrupt: () => unknown,
  ) =>
  async (...input: Input) => {
    if (moment === 'before the commit') await interrupt();
    const result = await write(...input);
    if (moment === 'after the commit') interrupt();
    return result;
  };

/** Stops one write right before it starts, until the test lets it go on. */
export function heldWrite() {
  let reached = () => {};
  let release = () => {};
  const started = new Promise<void>(resolve => {
    reached = resolve;
  });
  const open = new Promise<void>(resolve => {
    release = resolve;
  });
  return {
    hold() {
      reached();
      return open;
    },
    started,
    release: () => release(),
  };
}

const bookmarks = {
  'remember-daily-report': 'bookmarkDailyReport',
  'remember-health-summary': 'bookmarkHealthSummary',
  'remember-possibilities-report': 'bookmarkConversationPossibility',
  'remember-visit-questions': 'bookmarkAutomaticVisitQuestions',
} as const;

/** The same for the one writer that a save of a stored original uses. */
export function interruptStoredWrite(
  storage: StoredSaveOriginal['storage'],
  tool: GeneratedSaveToolId,
  moment: WriteMoment,
  interrupt: () => unknown,
) {
  if (tool === 'remember-conversation-answer') {
    const prepare = storage.prepareAnswerMemory;
    storage.prepareAnswerMemory = async (...input) => {
      const source = await prepare(...input);
      return (
        source && {
          ...source,
          commitTerminal: interruptWrite(
            source.commitTerminal,
            moment,
            interrupt,
          ),
        }
      );
    };
    return;
  }
  const writers = storage as unknown as Record<
    string,
    (...input: unknown[]) => Promise<unknown>
  >;
  const name = bookmarks[tool];
  writers[name] = interruptWrite(writers[name]!, moment, interrupt);
}

/** Interrupt inside the write's own transaction, right after it ran the first
 * statement that contains `text`; nothing is committed at that point. */
export function interruptTransaction(
  connection: StoredSaveOriginal['connection'],
  text: string,
  interrupt: () => void,
) {
  const transaction = connection.transaction;
  let armed = true;
  connection.transaction = operation =>
    transaction(tx =>
      operation({
        ...tx,
        async execute(query, params) {
          const result = await tx.execute(query, params);
          if (armed && query.includes(text)) {
            armed = false;
            interrupt();
          }
          return result;
        },
      }),
    );
}
