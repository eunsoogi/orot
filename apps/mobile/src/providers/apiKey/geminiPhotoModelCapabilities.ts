import evidence from './geminiCatalogEvidence.generated.json';

const models = new Map(evidence.models.map(model => [model.id, model]));

/** Model list methods prove routing, but not text I/O, image I/O, or tools.
 * The documented capability data supplements rather than replaces discovery. */
export function geminiConversationModelSupported(id: string) {
  return models.get(id)?.conversation === true;
}

/** Account catalog membership and generateContent must still be proven by the wire. */
export function geminiPhotoModelCapabilities(id: string) {
  return models.get(id)?.structuredImage === true
    ? { directPhoto: true as const, structuredPhoto: true as const }
    : {};
}
