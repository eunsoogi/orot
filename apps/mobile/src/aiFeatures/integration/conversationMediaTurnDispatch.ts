import type { MediaToolTurnPort } from '@orot/model-runtime';
import type { ConversationMediaTools } from './conversationMediaToolSource';
import {
  runConversationMediaToolTurn,
  type ConversationMediaToolOutcome,
} from './conversationMediaToolTurn';

/**
 * Runs the offered tools on a port with tool turns. `undefined` means the
 * port takes no tools, and the caller keeps its plain request. `request`
 * carries the original, which only `start` sends.
 */
export function runOfferedMediaTools<
  Request extends {
    readonly signal: AbortSignal;
    readonly isCurrent: () => boolean;
  },
>(
  turns: MediaToolTurnPort<Request> | undefined,
  media: ConversationMediaTools | null | undefined,
  request: Request,
): Promise<ConversationMediaToolOutcome> | undefined {
  if (!turns || !media?.tools.length) return undefined;
  return runConversationMediaToolTurn({
    media,
    signal: request.signal,
    isCurrent: request.isCurrent,
    start: tools => turns.start({ ...request, tools }),
  });
}

/** The answer of a tool turn, with sources only when a tool returned some. */
export function mediaToolAnswer(
  reply: Extract<ConversationMediaToolOutcome, { status: 'answer' }>,
) {
  if (reply.mediaConsentCurrent?.() === false)
    return { status: 'cancelled' as const };
  const { text, citations, mediaConsentCurrent } = reply;
  const guard = mediaConsentCurrent ? { mediaConsentCurrent } : {};
  return citations.length
    ? {
        status: 'answer' as const,
        text,
        ...guard,
        citations,
        mediaSources: reply.mediaSources,
      }
    : { status: 'answer' as const, text, ...guard };
}

/**
 * One file request: the offered tool turn, or the port's plain send when it
 * takes no tools. The plain send carries the offer, which is then empty.
 */
export async function sendMediaTurn<
  Request extends {
    readonly signal: AbortSignal;
    readonly isCurrent: () => boolean;
  },
>(
  port: {
    readonly toolTurns?: MediaToolTurnPort<Request>;
    send(request: Request): Promise<string | null>;
  },
  media: ConversationMediaTools | null | undefined,
  request: Request,
): Promise<ConversationMediaToolOutcome> {
  const toolTurn = runOfferedMediaTools(port.toolTurns, media, request);
  if (toolTurn) return toolTurn;
  const text = await port.send({ ...request, tools: media?.tools ?? [] });
  return text
    ? { status: 'answer', text, citations: [] }
    : { status: 'unavailable' };
}
