// The exact listed model pages document both Image input and Structured outputs.
// Catalog membership and generateContent support are independently required.
const imageModels = new Set([
  'gemini-4-carbon',
  'gemini-4-neon',
  'gemini-4-hydrogen',
  'gemini-3.8-flash',
  'gemini-3.6-flash',
  'gemini-3.1-flash-lite',
]);

/** Catalog membership and generateContent are still required by the wire parser. */
export function geminiPhotoModelCapabilities(id: string) {
  return imageModels.has(id)
    ? { directPhoto: true as const, structuredPhoto: true as const }
    : {};
}
