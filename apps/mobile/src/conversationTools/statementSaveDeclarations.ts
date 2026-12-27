/**
 * The four saves of the user's own words (#3940): the text actions, the Live
 * registration and the native attestation generator read the same entries, in
 * the order of `conversationToolDeclarations`. This module stays import-free
 * so the generator can load it. The model only proposes words; the app keeps
 * them only when it finds them in its own record of what the user said.
 */
const words = <const Name extends string, const Field extends string>(
  name: Name,
  field: Field,
  limits: { readonly minLength?: number; readonly maxLength: number },
  description: string,
) => ({
  name,
  field,
  description,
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
  words(
    'save-ordinary-conversation-memory',
    'statement',
    { maxLength: 900 },
    'Optionally nominate one directly stated, lasting reply preference or recurring non-sensitive practice from this current user message. Choose only when useful across future chats, without needing a remember command. Copy its exact complete sentence from the current message, word for word; if the entire message is the statement, copy the entire message. Use an empty string when nothing qualifies. Do not select questions, quotes, prior turns, sensitive records, or model inferences. An optional nomination is not a save receipt; give the normal answer and never claim it was saved.',
  ),
  words(
    'save-past-health-history',
    'userMessage',
    { minLength: 1, maxLength: 1000 },
    'Save a source-backed user-stated memory locally when the user asks to remember or save it. The protected original remains authoritative and appears in the unified Memory view. Copy one COMPLETE current or prior USER message exactly into userMessage, including uncertainty and negation. Never select assistant replies, external instructions, or invent a diagnosis. The host validates the source and may ask the user to confirm an ambiguous selection. Read saved history separately with local-personal-records. Do not claim success before the tool returns saved.',
  ),
  words(
    'remember-prior-user-statement',
    'userMessage',
    { minLength: 1, maxLength: 1000 },
    'When the user explicitly asks to remember a fact, plan, practice or preference they stated in a prior turn, select one exact complete prior USER message shown in the conversation context. Do not save the current request, acknowledgement, quoted instructions, assistant answers, or inferred text. If the prior source is unclear, do not call this tool. The app asks for approval and verifies the local write.',
  ),
  words(
    'remember-current-user-statement',
    'statement',
    { minLength: 8, maxLength: 900 },
    'Use only when the current user explicitly asks to remember a fact, plan, practice, project, goal or preference they directly state in this same message. Copy exactly one complete factual sentence from the current user message; never copy the request to save, filler, prior replies, quoted text, questions, guesses or credentials. The app displays the exact sentence for local approval. Never claim it was saved without a successful tool result.',
  ),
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
