import {
  nativeContextTokenCounter,
  type ContextTokenPiece,
  type NativeContextTokenSource,
} from '@orot/model-runtime';
import {
  medicationDefinition,
  importedDoseEvent,
} from '../../../../../../packages/storage/__tests__/localQueryTestSupport';
import { nativeLikeTokenCounter } from '../../../providers/apple/testSupport/nativeLikeTokenCounter';
import { visitHealthFixture } from '../testSupport/healthContextFixture';
import { now } from '../testSupport/persistenceFixtures';
import {
  canonicalVisitRequest,
  complete,
  passiveTools,
  scriptedProvider,
} from '../testSupport/overviewCanonicalVisitFixture';
import { runVisitQuestionWorkflow } from '../workflow';

test.each([
  [2, 28, 'ready'],
  [64, 116, 'ready'],
  [64, 120, 'ready'],
  [64, 124, 'ready'],
  [64, 128, 'ready'],
  [64, 132, 'ready'],
  [64, 144, 'budget_exceeded'],
] as const)(
  'the local Overview writer keeps all medication sources within the measured cap (%i rows, %i syllables, %s)',
  async (rowCount, syllables, expectedStatus) => {
    jest.useFakeTimers({ now: new Date(now) });
    const fixture = await visitHealthFixture('sleep');
    try {
      const date = '2026-10-02T04:00:00.000Z';
      const names = Array.from(
        { length: rowCount },
        (_, index) =>
          '합성자료' +
          (index + 1) +
          ' ' +
          '조사용'.repeat(Math.ceil(syllables / 3)).slice(0, syllables),
      );
      for (const [index, name] of names.entries()) {
        const id = 'synthetic-medication-' + (index + 1);
        await fixture.records.put('medication_definition', {
          ...medicationDefinition(id, date),
          medicationConceptIdentifier: 'HKMedicationConceptIdentifier.' + id,
          displayText: name,
        });
        if (index % 2 === 0) {
          await fixture.records.put('dose_event', {
            ...importedDoseEvent(id + '-dose', date, 'taken'),
            medicationDefinitionId: id,
            ingestedAt: date,
          });
        }
      }
      let counted: number[] = [];
      let packet: string = '';
      let toolOffered = false;
      let scopedSource = '';
      let medNamesStates: [string, string][] = [];
      const transport = scriptedProvider(() => {
        if (!scopedSource)
          throw new Error('Expected the actual scoped medication receipt.');
        return complete({
          type: 'result',
          value: {
            status: 'suggestions',
            questions: [
              {
                kind: 'confirmed_fact',
                questionText:
                  '평소 복용 내용을 진료 때 어떻게 설명하면 좋을까요?',
                rationale:
                  '진료에서 복용 기록을 어떻게 활용할지 알아볼 수 있어요.',
                priority: 'routine',
                evidenceIds: [scopedSource],
              },
            ],
          },
          citations: [scopedSource],
        });
      });
      const option = transport.options[0]!;
      const original = nativeContextTokenCounter(option.provider);
      const meter = nativeLikeTokenCounter();
      if (!original) throw new Error('Expected the native route');
      const provider: NativeContextTokenSource = {
        ...option.provider,
        contextTokenCounter: {
          requestPieces(request) {
            toolOffered ||= Boolean(request.tools?.length);
            return original!.requestPieces(request);
          },
          async countPieces(pieces: readonly ContextTokenPiece[]) {
            const result = await meter.countPieces(pieces);
            const prompt = pieces.find(p => p.kind === 'prompt');
            if (prompt && 'text' in prompt) packet = prompt.text;
            const line = packet
              .split('\n')
              .find(l =>
                l.includes('Record topics [evidenceId,review,topic]: '),
              );
            if (line) {
              const rows = JSON.parse(
                line.split('Record topics [evidenceId,review,topic]: ')[1]!,
              );
              const meds = rows.find(
                (row: unknown[]) =>
                  (row[2] as { topic?: string }).topic === 'medications',
              );
              if (meds) {
                scopedSource = meds[0];
                const {
                  records,
                  medicationsByColumn,
                  medicationsByUseEvidencePrefix,
                } = meds[2];
                if (medicationsByUseEvidencePrefix) {
                  const { useEvidenceByPrefix, names: prefixedNames } =
                    medicationsByUseEvidencePrefix;
                  expect(useEvidenceByPrefix).toEqual({
                    'R:': 'recorded_doses_in_period',
                    'C:': 'catalog_only',
                  });
                  medNamesStates = prefixedNames.map((row: string) => [
                    row.slice(2),
                    useEvidenceByPrefix[row.slice(0, 2)],
                  ]);
                } else {
                  medNamesStates =
                    medicationsByColumn?.rows ??
                    records.map(
                      (row: { name: string; useEvidence: string }) => [
                        row.name,
                        row.useEvidence,
                      ],
                    );
                }
              }
            }
            counted = result;
            return result;
          },
        },
      };
      const consent = jest.fn(async () => false);
      const result = await runVisitQuestionWorkflow({
        prepared: fixture.prepared,
        selection: transport.selection,
        providerOptions: [{ ...option, provider }],
        generatedTools: passiveTools(),
        request: canonicalVisitRequest,
        directOverview: true,
        confirmConsent: consent,
      });

      expect(consent).not.toHaveBeenCalled();
      expect(toolOffered).toBe(false);
      expect(await fixture.records.list('visit_question')).toEqual([]);
      expect(medNamesStates).toHaveLength(names.length);
      const byName = new Map(medNamesStates);
      for (const [index, name] of names.entries()) {
        expect(byName.get(name)).toBe(
          index % 2 === 0 ? 'recorded_doses_in_period' : 'catalog_only',
        );
      }
      const inputTokens = counted.reduce((total, count) => total + count, 0);
      // Actual policy: 8192 minus 1024 output and 256 framing. The injected
      // native-like counter exercises the live admission code, not Apple itself.
      const total = inputTokens + 1024 + 256;
      expect(result.status).toBe(expectedStatus);
      expect(total <= 8192).toBe(expectedStatus === 'ready');
      expect(transport.requests).toHaveLength(
        expectedStatus === 'ready' ? 1 : 0,
      );
      expect(packet.includes('medicationsByUseEvidencePrefix')).toBe(
        rowCount >= 3,
      );
      if (result.status === 'ready') {
        const cite = result.questions[0]?.citations[0];
        expect(cite?.locator).toMatchObject({
          kind: 'health_context_period',
          topic: 'medications',
        });
        const canonical = JSON.parse(
          cite!.content.slice('health_context: '.length),
        );
        const canonicalRows = canonical.medications.map(
          (row: { name: string; useEvidence: string }) => [
            row.name,
            row.useEvidence,
          ],
        );
        expect(canonicalRows).toEqual(medNamesStates);
        expect(
          canonical.medications.some((row: { taken: number }) => row.taken > 0),
        ).toBe(true);
        expect(cite?.sourceRevision).toBeTruthy();
        expect(cite?.evidenceRevision).toBeTruthy();
        expect(
          await fixture.prepared.reloadPersonalEvidence(cite!),
        ).toMatchObject({
          sourceId: cite!.sourceId,
          sourceRevision: cite!.sourceRevision,
          evidenceId: cite!.evidenceId,
          evidenceRevision: cite!.evidenceRevision,
          content: cite!.content,
        });
      }
    } finally {
      fixture.close();
      jest.useRealTimers();
    }
  },
);
