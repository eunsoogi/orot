import {
  conversationToolDescriptions,
  type ConversationToolId,
} from './conversationToolDeclarations';

/**
 * The four saves of the user's own words (#3940): the text actions, the Live
 * registration and the native attestation generator read the same entries, in
 * the order of `conversationToolDeclarations`. This module imports only the
 * shared descriptions, so the generator can load it. The model only proposes words; the app keeps
 * them only when it finds them in its own record of what the user said.
 */
const words = <
  const Name extends ConversationToolId,
  const Field extends string,
>(
  name: Name,
  field: Field,
  limits: { readonly minLength?: number; readonly maxLength: number },
) => ({
  name,
  field,
  description: conversationToolDescriptions[name],
  inputSchema: {
    type: 'object' as const,
    properties: {
      [field]: { type: 'string' as const, ...limits },
    } as Record<
      Field,
      { type: 'string'; minLength?: number; maxLength: number }
    >,
    required: [field],
    additionalProperties: false as const,
  },
});

export const statementSaveDeclarations = Object.freeze([
  words('save-ordinary-conversation-memory', 'statement', { maxLength: 900 }),
  words('save-past-health-history', 'userMessage', {
    minLength: 1,
    maxLength: 1000,
  }),
  words('remember-prior-user-statement', 'userMessage', {
    minLength: 1,
    maxLength: 1000,
  }),
  words('remember-current-user-statement', 'statement', {
    minLength: 8,
    maxLength: 900,
  }),
]);

export type StatementSaveToolId =
  (typeof statementSaveDeclarations)[number]['name'];

export function statementSaveDeclaration<Name extends string>(id: Name) {
  return statementSaveDeclarations.find(item => item.name === id) as
    | Extract<(typeof statementSaveDeclarations)[number], { name: Name }>
    | undefined;
}

/** The proposed words when the input is exactly the declared field. */
export function proposedStatement(id: string, value: unknown) {
  const declared = statementSaveDeclarations.find(item => item.name === id);
  if (
    !declared ||
    !value ||
    typeof value !== 'object' ||
    Object.keys(value).length !== 1 ||
    !Object.hasOwn(value, declared.field)
  )
    return;
  const proposed = (value as Record<string, unknown>)[declared.field];
  return typeof proposed === 'string' && proposed.length <= 1000
    ? proposed
    : undefined;
}
