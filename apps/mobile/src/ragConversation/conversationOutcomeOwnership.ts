/** A committed result may survive Stop, but never regain ownership from a newer request. */
export function ownsOutcome(
  current: boolean,
  ownsController: boolean,
  request: {
    readonly committed?: boolean;
    readonly summaryCommitted?: boolean;
  },
): boolean {
  return (
    current ||
    (ownsController && Boolean(request.committed || request.summaryCommitted))
  );
}

/** The composer may lose a record grant after its sender resolves. */
export function acceptMedia(
  outcome: import('./outcome').RagConversationOutcome,
  id: number,
  cancel: (id: number) => void,
) {
  if (outcome.status !== 'answer' || outcome.mediaConsentCurrent?.() !== false)
    return true;
  cancel(id);
  return false;
}
