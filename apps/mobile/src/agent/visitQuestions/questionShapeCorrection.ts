/** Only the wire shape failed. Citation binding, unsafe copy and unsupported
 * facts are never listed: their own rules decide whether they can be corrected. */
const shapeReasons: ReadonlySet<string> = new Set([
  'The response must be an object.',
  'The response status is not supported.',
  'A visit requires one to five question candidates.',
  'A question contains unsupported fields.',
  'A question text is invalid.',
  'A rationale or priority is invalid.',
  'A question kind is invalid.',
]);

export const questionShapeCorrection = (reason: string) =>
  shapeReasons.has(reason)
    ? 'The previous response did not match the result schema. Return the complete structured response again with only the schema fields: one to five questions, each with a kind, a short Korean questionText, a short Korean rationale, a priority of routine or important and its exact current evidenceIds. Keep the same supported facts, uncertainty and safety constraints.'
    : undefined;
