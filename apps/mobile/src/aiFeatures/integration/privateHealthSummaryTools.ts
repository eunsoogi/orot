import type { EvidenceSearchTool } from '@orot/agent-runtime';
import { APPLE_PROVIDER_ID } from '@orot/provider-apple';

/** Keep the existing local tool capabilities and parameter schemas. Only the
 * on-device private Summary uses this shorter SDK-facing description. */
export function toolsForProvider(
  selected: { readonly provider: { readonly id: string } },
  health: EvidenceSearchTool,
  documents: EvidenceSearchTool,
): readonly EvidenceSearchTool[] {
  if (selected.provider.id !== APPLE_PROVIDER_ID) return [health, documents];
  return [
    {
      ...health,
      description:
        'Read stored health topics (no HealthKit refresh). Explicit ISO intervals are half-open in an IANA zone. Report workout overlap. Dose history is medications-only; follow hasMore.',
    },
    {
      ...documents,
      description:
        'After local-health-context sets the period, search imported documents by topic, test or title.',
    },
  ];
}
