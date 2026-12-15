import type { EvidenceItem } from '@orot/agent-runtime';
import {
  localSummaryOption,
  privateCloudOption,
  remoteSummaryOption,
} from '../../testSupport/summaryOptions';
import { publicSummaryTaskForProvider } from '../../../aiFeatures/integration/publicSummaryTask';
import { localOnlyHealthSummaryTask } from '../../../aiFeatures/integration/localOnlyHealthSummaryTask';
import { healthContextFixture } from '../../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';
import { LocalEvidenceReferenceRegistry } from '../../../aiFeatures/integration/evidenceRegistry';
import {
  input,
  record,
} from '../../../ragConversation/testSupport/structuredPossibilityReportFixture';
import { serializeAppleRequest } from '../serializeRequest';

test.each([localSummaryOption, privateCloudOption])(
  'compacts only owned aggregate rows on both actual Summary task routes for $modelId',
  async option => {
    const fixture = await healthContextFixture();
    try {
      const health = fixture.item;
      const external: EvidenceItem = {
        ...record,
        evidenceId: 'public-lookalike',
        sourceKind: 'external_medical',
        content: health.content,
      };
      const raw: EvidenceItem = {
        ...record,
        evidenceId: 'unissued-lookalike',
        sourceKind: 'personal_record',
        content: health.content,
      };
      const foreign = new LocalEvidenceReferenceRegistry();
      for (const [factory, extra] of [
        [publicSummaryTaskForProvider, [raw, external]],
        [localOnlyHealthSummaryTask, [raw]],
      ] as const) {
        const taskInput = {
          ...input,
          evidence: { ...input.evidence, items: [health, ...extra] },
        };
        const produce = (registry: LocalEvidenceReferenceRegistry) =>
          factory(option, registry).createMessages(taskInput);
        const originals = produce(fixture.registry);
        const unmarked = originals.map(message => ({ ...message }));
        const render = (messages: typeof originals) =>
          serializeAppleRequest({ messages }).prompt;
        const actual = render(originals);
        const baseline = render(unmarked);
        const body = (wire: string) =>
          JSON.parse(wire.split('\n')[0]!.slice(6));
        expect(body(actual).records[0]).toMatchObject({
          evidenceId: health.evidenceId,
          content: { kind: 'health_context', facts: { topic: 'measurements' } },
        });
        expect(body(actual).records.slice(1)).toEqual(
          body(baseline).records.slice(1),
        );
        expect(render(produce(foreign))).toBe(baseline);
        const nonApple = factory(
          remoteSummaryOption,
          fixture.registry,
        ).createMessages(taskInput);
        expect(render(nonApple)).toBe(
          render(nonApple.map(message => ({ ...message }))),
        );
        expect(actual.split('\n').slice(1)).toEqual(
          baseline.split('\n').slice(1),
        );
      }
    } finally {
      fixture.close();
    }
  },
);
