import { utf8ByteLength, type EvidenceItem } from '@orot/agent-runtime';
import {
  compactRoutedHealthEvidence,
  shareCanonicalHealthRows,
} from './compactRoutedHealthEvidence';
import { materialKey } from '../aiFeatures/integration/materialWords';
import { isObject } from './taskHistory';

const healthContextPrefix = 'health_context: ';

/** Keep the report's exact records and represent a shared calendar only once.
 * Unowned, mixed, already-packed, or unequal-period evidence keeps its original wire. */
export function ownedConsultedCalendarMessage(
  body: Record<string, unknown>,
  items: readonly EvidenceItem[],
  owns?: (item: EvidenceItem) => boolean,
) {
  const original = JSON.stringify(body);
  const { evidence, dayTableLayout } = body;
  if (
    !owns ||
    !Array.isArray(evidence) ||
    evidence.length !== items.length ||
    Object.hasOwn(body, 'healthContextShared') ||
    (dayTableLayout !== undefined && typeof dayTableLayout !== 'string')
  )
    return original;
  try {
    const rows = evidence.map((row, index) => {
      const item = items[index]!;
      if (
        !isObject(row) ||
        item.sourceKind !== 'personal_record' ||
        !owns(item) ||
        !item.content.startsWith(healthContextPrefix)
      )
        return;

      if (row.content !== item.content) {
        const [expected] = compactRoutedHealthEvidence(
          [{ evidenceId: item.evidenceId, content: item.content }],
          [item],
          owns,
        ) as Array<{ content: unknown }>;
        return JSON.stringify(row.content) === JSON.stringify(expected?.content)
          ? row
          : undefined;
      }
      return {
        ...row,
        content: {
          health_context: JSON.parse(
            item.content.slice(healthContextPrefix.length),
          ),
        },
      };
    });
    const packed = shareCanonicalHealthRows(rows);
    if (
      !packed ||
      !isObject(packed.shared[materialKey(packed.shared, 'period')])
    )
      return original;
    const result = {
      ...body,
      evidence: packed.evidence,
      healthContextShared: packed.shared,
      dayTableLayout: [
        dayTableLayout,
        'Apply healthContextShared to every health_context record.',
      ]
        .filter(Boolean)
        .join(' '),
    };

    const packedWire = JSON.stringify(result);
    return utf8ByteLength(packedWire) < utf8ByteLength(original)
      ? packedWire
      : original;
  } catch {
    return original;
  }
}
