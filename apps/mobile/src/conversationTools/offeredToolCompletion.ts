import { liveConversationReadDeclarations } from '../voiceConversation/liveConversationReadDeclarations';
import type { ConversationToolOffer } from './conversationToolOffer';
import {
  readOutsideConsent,
  toolWithNothingToActOn,
  type DeclaredResultTool,
  type ModelFacingTool,
} from './declaredToolResults';
import { generatedSaveDeclarations } from './generatedSaveDeclarations';
import { healthContextToolDefinition } from './healthContextToolDefinition';
import { statementSaveDeclarations } from './statementSaveDeclarations';

/** What a model reads about each declared tool other than a search. A search
 * definition comes with its consent-checked adapter. */
export const stockToolDefinitions: readonly ModelFacingTool[] = [
  healthContextToolDefinition('rag'),
  ...liveConversationReadDeclarations.map(
    ({ name, description, parameters }) => ({
      id: name,
      description,
      inputSchema: parameters as unknown as ModelFacingTool['inputSchema'],
    }),
  ),
  ...statementSaveDeclarations.map(({ name, description, inputSchema }) => ({
    id: name,
    description,
    inputSchema,
  })),
  ...generatedSaveDeclarations.map(({ name, description, parameters }) => ({
    id: name,
    description,
    inputSchema: parameters,
  })),
];

/**
 * Every offered tool the request did not bind, in declaration order, with the
 * result it declares. A route binds what it can run and passes the rest
 * through here, so its list always equals the shared offer. The tools returned
 * have no handler: a call reads, writes and sends nothing.
 */
export function unboundToolResults(
  offer: ConversationToolOffer,
  bound: readonly { readonly id: string }[],
  request: {
    /** Reads this request's consent does not cover. */
    readonly outsideConsent?: (id: string) => boolean;
    /** Definitions the route already holds, for example a search adapter. */
    readonly definitions?: readonly ModelFacingTool[];
  } = {},
): DeclaredResultTool[] {
  const owned = new Set(bound.map(({ id }) => id));
  const definitions = [...(request.definitions ?? []), ...stockToolDefinitions];
  return offer.offered
    .filter(id => !owned.has(id))
    .map(id => {
      const definition = definitions.find(tool => tool.id === id);
      const declared =
        definition &&
        ((request.outsideConsent?.(id) && readOutsideConsent(definition)) ||
          toolWithNothingToActOn(definition));
      // Leaving the tool out would change the list without saying so.
      if (!declared) throw new Error('An offered tool has no declared result.');
      return declared;
    });
}

/** The saves a request binds, with the declared results of the other tools. */
export const bindBesideDeclared = <Action extends { readonly id: string }>(
  {
    declaredResultTools,
  }: { declaredResultTools?: readonly DeclaredResultTool[] },
  actions: readonly Action[] = [],
) => ({
  actions,
  declaredResultTools: declaredResultTools?.filter(
    tool => !actions.some(({ id }) => id === tool.id),
  ),
});
