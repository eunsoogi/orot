/** The list identity of each kept answer or report in the Memory screen. A status
 * line of a conversation opens and takes back the same row by this identity. */
const prefixes = {
  answer: 'conversation-answer:',
  report: 'generated-report:',
  health_summary_section: 'generated-health-summary-section:',
  conversation_disease_possibilities: 'generated-conversation-disease-report:',
  disease_possibilities: 'generated-disease-report:',
  visit_questions: 'generated-visit-questions:',
} as const;

export const savedBookmarkId = (
  kind: keyof typeof prefixes,
  artifactId: string,
) => prefixes[kind] + artifactId;
