import {
  providerModelLifecycleAllows,
  type ModelCatalogLifecycle,
  type ModelCatalogPurpose,
} from '../modelCatalogLifecycle';
import evidence from './geminiCatalogEvidence.generated.json';

const models = new Map(evidence.models.map(model => [model.id, model]));
const decisions = new Map(evidence.decisions.map(model => [model.id, model]));

function declaredLifecycle(value: string): ModelCatalogLifecycle | undefined {
  if (value === 'active' || value === 'deprecated' || value === 'retired')
    return value;
}

/** Wire discovery keeps operating deprecated rows so an exact saved choice
 * can keep working. Selection/adoption is governed separately below. */
export function geminiWireHasConversationEvidence(id: string) {
  return models.get(id)?.conversation === true;
}

export function geminiConversationModelSupported(
  id: string,
  purpose: ModelCatalogPurpose,
) {
  const model = models.get(id);
  return (
    model?.conversation === true &&
    providerModelLifecycleAllows(declaredLifecycle(model.lifecycle), purpose)
  );
}

/** Account membership and generateContent must still be proven by the wire. */
export function geminiPhotoModelCapabilities(id: string) {
  return models.get(id)?.structuredImage === true
    ? { directPhoto: true as const, structuredPhoto: true as const }
    : {};
}

/** The dedicated Decisions endpoint is not a text generation capability. */
export function geminiDecisionModelSupported(
  id: string,
  input: 'text' | 'image',
  purpose: ModelCatalogPurpose,
) {
  const model = decisions.get(id);
  return (
    model?.[input] === true &&
    providerModelLifecycleAllows(declaredLifecycle(model.lifecycle), purpose)
  );
}
