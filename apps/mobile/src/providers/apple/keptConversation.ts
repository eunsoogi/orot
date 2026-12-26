import type {
  ConversationInvocation,
  LanguageModelRequest,
  LanguageModelResponse,
} from '@orot/model-runtime';
import { asideText, type KeptAside } from './keptAside';
import {
  hasEvidence,
  keptAnswer,
  type KeptBase,
  type KeptRetry,
} from './keptRequest';
import type { AppleNativeRequest } from './schema';

interface Kept {
  readonly conversation: string;
  readonly session: string;
  readonly identity: string;
  readonly base: KeptBase;
  history: readonly string[];
  /** `lookup` waits for this turn's tool result, `answered` for the next turn.
   * `stopped` can only choose this turn's lookup: the app ends an answer that
   * needs evidence. The next answer then rebuilds unless a lookup followed.
   * `cut` reached the output limit: only the same request, sent once more, continues. */
  phase: 'running' | 'stopped' | 'cut' | 'lookup' | 'answered';
  reply: ReadonlySet<string>;
}

export interface KeptAttempt {
  readonly wire: AppleNativeRequest;
  readonly session: string;
  readonly rebuilt: boolean;
  /** Leaving out small-task instructions or tool declarations can make room. */
  readonly canShrink: boolean;
  settle(outcome?: LanguageModelResponse | 'stopped' | 'cut'): void;
}

/** Decides whether the single kept session still equals the saved conversation.
 *
 * It continues only when the same conversation, instructions, tools and earlier
 * turns arrive, and the one new exchange is the reply this session completed.
 * Everything else rebuilds from the saved history in the request: an app
 * restart, a failed or corrected answer, Stop, a deleted turn, another model's
 * turn, changed settings, a new summary, and any error. */
export function createKeptConversation(newSession: () => string) {
  let kept: Kept | undefined;
  let asides: { conversation: string; instructions: string[] } | undefined;
  const drop = () => {
    kept = undefined;
  };
  return {
    /** Run a small request in this conversation's session, when it has one. The
     * next session reads the instructions once instead of on every turn. */
    aside(
      conversation: string,
      { instructions, wire }: KeptAside,
      lookup = false,
    ): AppleNativeRequest | undefined {
      if (asides?.conversation !== conversation)
        asides = { conversation, instructions: [] };
      if (!asides.instructions.includes(instructions))
        asides.instructions = [...asides.instructions, instructions].slice(-4);
      if (kept?.conversation !== conversation) return;
      if (kept.phase !== 'answered' && !(lookup && kept.phase === 'stopped'))
        return;
      const known = kept.base.asides.findIndex(
        (text, index) => text === asideText(instructions, index),
      );
      return wire(kept.session, known);
    },
    /** The lookup that the app asked for after an answer without evidence, which it
     * stopped or refused. Its result continues the session. */
    lookedUp(session: string) {
      if (kept?.session === session) kept.phase = 'lookup';
    },
    answer(
      request: LanguageModelRequest,
      { id: conversation, unusedReplyFields }: ConversationInvocation,
      /** `smaller` rebuilds with only what an answer needs, after the window was
       * full. `other` asks the same session for something else than the lookup
       * that its reply repeated. */
      again?: KeptRetry,
      /** The app sends the request once more, because its reply was cut. */
      repeated = false,
    ): KeptAttempt | undefined {
      const parts = keptAnswer(request, unusedReplyFields, again);
      const lean = again === 'smaller';
      const lookup = hasEvidence(request);
      if (!parts) {
        // Such as a correction: its reply never enters the kept session.
        drop();
        return;
      }
      const { history, identity } = parts;
      const same =
        !lean &&
        kept?.conversation === conversation &&
        kept.identity === identity &&
        (repeated || lookup
          ? kept.phase === (repeated ? 'cut' : 'lookup') &&
            sameHistory(kept.history, history)
          : kept.phase === 'answered' &&
            appendsReply(kept.history, history, kept.reply));
      const continued = same
        ? parts.wire(kept!.session, kept!.base)
        : undefined;
      const base = continued
        ? kept!.base
        : {
            ...parts.base,
            asides:
              !lean && asides?.conversation === conversation
                ? asides.instructions.map(asideText)
                : [],
          };
      const session = continued ? kept!.session : newSession();
      const current: Kept = {
        conversation,
        session,
        identity,
        base,
        history,
        phase: 'running',
        reply: new Set(),
      };
      kept = current;
      return {
        session,
        rebuilt: !continued,
        canShrink: base.asides.length > 0 || lookup,
        wire: continued ?? parts.wire(session, base)!,
        settle(response) {
          if (kept !== current) return;
          if (response === 'stopped' || response === 'cut')
            current.phase = response;
          else if (response?.finishReason === 'tool_calls')
            current.phase = 'lookup';
          else if (response?.finishReason === 'complete') {
            current.phase = 'answered';
            current.reply = new Set(texts(response.structuredOutput));
          } else drop();
        },
      };
    },
    drop,
  };
}

const sameHistory = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((block, index) => block === b[index]);

/** The first saved exchange also adds the header that describes the blocks. */
function appendsReply(
  before: readonly string[],
  after: readonly string[],
  reply: ReadonlySet<string>,
) {
  if (after.length !== Math.max(before.length, 1) + 1) return false;
  if (!sameHistory(before, after.slice(0, before.length))) return false;
  const added = after[after.length - 1]!;
  try {
    // The app may add a notice on a new line below the validated answer.
    return texts(JSON.parse(added.slice(added.indexOf('{')))).some(text =>
      [...reply].some(own => text === own || text.startsWith(`${own}\n`)),
    );
  } catch {
    return false;
  }
}

/** Every string value, without the names of the fields. */
function texts(value: unknown): string[] {
  if (typeof value === 'string') return value.trim() ? [value.trim()] : [];
  if (typeof value !== 'object' || value === null) return [];
  return Object.values(value).flatMap(texts);
}
