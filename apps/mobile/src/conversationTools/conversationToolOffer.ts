import {
  conversationToolDeclarations,
  type ConversationToolDeclarations,
} from './conversationToolDeclarations';
import {
  conversationToolPreconditions,
  type ConversationToolExclusionReason,
  type ConversationToolPrecondition,
} from './conversationToolPreconditions';

/**
 * What the list of one AI request depends on: the model and the search
 * consent. The feature names who asks; it is kept for diagnostics and tests
 * and never changes the result, so every feature gets the same tools (#3937).
 */
export interface ConversationToolRequest {
  readonly feature:
    | 'conversation'
    | 'voice-call'
    | 'daily-summary'
    | 'disease-possibility'
    | 'health-pattern'
    | 'recording-candidates'
    | 'recording-recap'
    | 'visit-questions';
  /** What the selected model can do. */
  readonly model: {
    readonly toolCalling: boolean;
    /** The model of a call: it speaks and writes no answer. */
    readonly speechOnly?: true;
  };
  /** Tool IDs whose search recipient the existing consent covers for this
   * request. This only reads consent state; it never grants or widens it. */
  readonly searchConsent: readonly string[];
  /** A feature's bound scope (for example one report period). It limits what
   * an offered read returns at execution time; it never removes a tool. */
  readonly boundScope?: string;
}

export interface ConversationToolExclusion<Id extends string = string> {
  readonly id: Id;
  /** The first declared precondition the request does not meet. */
  readonly precondition: ConversationToolPrecondition;
  readonly reason: ConversationToolExclusionReason;
}

export interface ConversationToolOffer<Id extends string = string> {
  /** Offered tool IDs, in declaration order. */
  readonly offered: readonly Id[];
  /** Each declared tool left out, with its one declared reason. */
  readonly excluded: readonly ConversationToolExclusion<Id>[];
  readonly offers: (id: string) => boolean;
  /**
   * The last step of every route that hands tools to a model: keep only the
   * tools offered. An undeclared ID is never offered, so a route cannot add
   * a tool, or keep one the request does not qualify for, on its own.
   */
  readonly select: <T extends { readonly id: string }>(
    tools: readonly T[],
  ) => T[];
}

function meets(
  request: ConversationToolRequest,
  id: string,
  fact: ConversationToolPrecondition,
) {
  if (fact === 'search-consent') return request.searchConsent.includes(id);
  return fact === 'speech-only-model'
    ? request.model.speechOnly === true
    : request.model.toolCalling;
}

/**
 * The one shared tool-list builder. It decides from the declared
 * preconditions alone which declared tools a request is offered, and why each
 * other tool is not. It offers; it does not authorize. Consent, scope,
 * protected-data and owner checks still run when a tool executes, and an
 * offered tool that a request cannot run answers with its declared result
 * (`declaredToolResults.ts`).
 */
export function offerConversationTools<
  D extends ConversationToolDeclarations = typeof conversationToolDeclarations,
>(
  request: ConversationToolRequest,
  declarations: D = conversationToolDeclarations as unknown as D,
): ConversationToolOffer<D[keyof D]['id']> {
  type Id = D[keyof D]['id'];
  const offered: Id[] = [];
  const excluded: ConversationToolExclusion<Id>[] = [];
  for (const tool of Object.values(declarations)) {
    const missing = tool.requires.find(fact => !meets(request, tool.id, fact));
    if (missing === undefined) offered.push(tool.id as Id);
    else
      excluded.push({
        id: tool.id as Id,
        precondition: missing,
        reason: conversationToolPreconditions[missing],
      });
  }
  const offeredSet = new Set<string>(offered);
  const offers = (id: string) => offeredSet.has(id);
  return Object.freeze({
    offered: Object.freeze(offered),
    excluded: Object.freeze(excluded),
    offers,
    select: <T extends { readonly id: string }>(tools: readonly T[]) =>
      tools.filter(tool => offers(tool.id)),
  });
}
