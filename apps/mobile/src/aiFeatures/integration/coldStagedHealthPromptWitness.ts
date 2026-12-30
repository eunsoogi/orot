import { stableJson } from './evidenceUtils';
import type { EvidenceItem } from '@orot/agent-runtime';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import { healthContextContent } from './healthContextEvidence';
import type { RecoveredPeriodObserver } from './coldObservationPolicy';
import { stableEvidenceReference } from './stableEvidenceReference';

export function coldStagedHealthPromptWitness(
  registry: LocalEvidenceReferenceRegistry,
) {
  const admitted = new Map<string, string>();
  const recover: RecoveredPeriodObserver = (item, document) => {
    if (!item.content.startsWith('health_context: ')) return;
    if (!document) {
      admitted.set(stableEvidenceReference(item), item.content);
      return;
    }
    const { scope, report } = document;
    // This source was already opened by the protected cold validator. No additional read.
    const prefix = 'health_context: ';
    // Object order can change on readback; the wire still uses the untouched saved bytes.
    const saved = stableJson(JSON.parse(item.content.slice(prefix.length)));
    const sameFacts = (content: string) =>
      content.startsWith(prefix) &&
      stableJson(JSON.parse(content.slice(prefix.length))) === saved;
    const matches = (['summary', 'weekly', 'daily'] as const).some(
      detail =>
        sameFacts(
          registry.redactText(
            healthContextContent(scope, report, detail, false),
          ),
        ) ||
        (detail === 'summary' &&
          sameFacts(
            registry.redactText(
              healthContextContent(scope, report, detail, true),
            ),
          )),
    );
    if (!matches)
      throw new Error('The saved staged analysis projection changed.');
    admitted.set(stableEvidenceReference(item), item.content);
  };
  const owns = (item: EvidenceItem) =>
    admitted.get(stableEvidenceReference(item)) === item.content;
  return { recover, owns };
}
