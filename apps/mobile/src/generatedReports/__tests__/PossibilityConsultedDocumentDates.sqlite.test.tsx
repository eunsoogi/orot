import { providerSuccess } from '@orot/model-runtime';
import { parseMedicalDocumentExcerpt } from '../../healthEvidence/medicalDocumentExcerpt';
import { finishRagConversation } from '../../aiFeatures/integration/finishRagConversation';
import {
  saveSyntheticDocument,
  syntheticCheckupDocument,
  SYNTHETIC_IMPORTED_AT,
} from '../../medicalDocuments/testSupport/syntheticCheckupDocument';
import { serializeAppleRequest } from '../../providers/apple/serializeRequest';
import { optInStagedConsultedPossibility } from '../../ragConversation/routedPossibilityVersions';
import { runRagConversationTurn } from '../../ragConversation/service';
import { answer } from '../../ragConversation/testSupport/structuredPossibilityReportFixture';
import { preparedConsultedRoute } from '../testSupport/possibilityConsultedRouteFixture';

jest.mock('../../storage/nativeProtectedData', () => ({
  ...jest.requireActual('../../storage/nativeProtectedData'),
  createNativeProtectedDataWitness: jest.fn(),
}));
jest.mock('../../storage/secureDatabase', () => ({
  isCurrentLocalAgentMemoryDatabase: jest.fn(),
  openLocalStorage: jest.fn(),
}));
jest.mock('../../storage/secureConversationArchiveDatabase', () => ({
  openLocalConversationArchiveDatabase: jest.fn(),
}));

const importDate = SYNTHETIC_IMPORTED_AT.slice(0, 10);
const confirmedDate = '2035-03-01';
const secondTitle = 'second-synthetic-annual-check.pdf';
const wrong = `검진은 ${importDate}에 시행되었어요.`;
const supported = '2026-10-01에 기록된 심박수는 72 count/min이에요.';

test.each([
  'repeat-error',
  'one-repair',
  'received-exam',
  'received-date',
  'negated-administration',
  'separate-measurement',
  'confirmed',
  'mixed-wrong-owner',
  'mixed-correct-owner',
  'mixed-contained-title',
  'mixed-separate-short-title',
] as const)(
  'the fresh report keeps clinical dates separate from imported metadata (%s)',
  async mode => {
    const {
      options,
      retention,
      bridge,
      f,
      stock,
      controller,
      signal,
      turnId,
      document,
    } = await preparedConsultedRoute('disclosed-document');
    try {
      if (!document)
        throw Error('Missing real SQLite document import fixture.');
      await saveSyntheticDocument(
        f.db,
        syntheticCheckupDocument(document.id, document.title),
        mode === 'confirmed' ? confirmedDate + 'T00:00:00Z' : undefined,
      );
      const overlapping =
        mode === 'mixed-contained-title' ||
        mode === 'mixed-separate-short-title';
      const knownTitle = overlapping
        ? 'document-for-admission-only.pdf'
        : secondTitle;
      const mixed =
        mode === 'mixed-wrong-owner' ||
        mode === 'mixed-correct-owner' ||
        overlapping;
      if (mixed)
        await saveSyntheticDocument(
          f.db,
          syntheticCheckupDocument(
            '00000000-0000-4000-8000-000000000299',
            knownTitle,
          ),
          confirmedDate + 'T00:00:00Z',
        );
      await retention.startRequest(options.question, signal);
      let finalCalls = 0;
      const bad =
        mode === 'received-exam'
          ? `건강검진은 ${importDate}에 받았어요.`
          : mode === 'received-date'
            ? '검진을 받은 날짜는 2035년 3월 10일이에요.'
            : mode === 'mixed-wrong-owner'
              ? `${knownTitle}도 참고했고, ${document.title} 검진일은 ${confirmedDate}이에요.`
              : mode === 'mixed-contained-title'
                ? `${document.title}의 검사일은 ${confirmedDate}입니다.`
                : wrong;
      const repeatError =
        mode === 'repeat-error' ||
        mode === 'received-exam' ||
        mode === 'received-date' ||
        mode === 'mixed-wrong-owner' ||
        mode === 'mixed-contained-title';
      const safe =
        mode === 'negated-administration'
          ? `검진일은 ${importDate}로 확인된 것이 아니에요. 그 날짜는 문서를 가져온 날이에요. ${supported}`
          : mode === 'mixed-correct-owner' ||
              mode === 'mixed-separate-short-title'
            ? `${document.title}의 검진일은 미확인이고, ${knownTitle} 검진일은 ${confirmedDate}이에요.`
            : supported;
      const correct =
        mode === 'confirmed' ? `검진은 ${confirmedDate}에 시행되었어요.` : safe;
      const outcome = await runRagConversationTurn(
        optInStagedConsultedPossibility({
          ...options,
          workflow: {
            ...options.workflow,
            provider: {
              ...options.workflow.provider,
              async generate(request, context) {
                const response = await options.workflow.provider.generate(
                  request,
                  context,
                );
                if (
                  request.responseFormat?.name !== 'consulted_possibility_final'
                )
                  return response;
                finalCalls++;
                const wrongDate =
                  repeatError || (mode === 'one-repair' && finalCalls === 1);
                const value = {
                  type: 'result',
                  value: {
                    answerKind: 'grounded',
                    ...answer,
                    observations: wrongDate ? bad : correct,
                  },
                };
                return providerSuccess({
                  text: JSON.stringify(value),
                  structuredOutput: value,
                  toolCalls: [],
                  finishReason: 'complete' as const,
                });
              },
            },
          },
        }),
        { signal },
      );
      await finishRagConversation({
        outcome,
        retention: bridge,
        signal,
        publicSearch: { status: 'success' },
        continuation: false,
      });
      const wires = stock.generate.mock.calls
        .filter(
          ([request]) =>
            request.responseFormat?.name === 'consulted_possibility_final',
        )
        .map(([request]) => serializeAppleRequest(request, 8192));
      const [saved] = await f.storage.readSessionMany('selected', 0, [turnId]);
      expect({
        wireCalls: wires.length,
        storedUnconfirmedDate: Boolean(saved?.answer.includes(bad)),
      }).toEqual({
        wireCalls: repeatError || mode === 'one-repair' ? 2 : 1,
        storedUnconfirmedDate: false,
      });
      for (const wire of wires) {
        expect(wire.prompt).toContain(document.title);
        expect(wire.prompt).not.toContain('importedAt');
        expect(wire.prompt).not.toContain(importDate);
        const payload = JSON.parse(wire.prompt.slice('user: '.length)) as {
          evidence: readonly { content: unknown }[];
        };
        const documentRows = payload.evidence.flatMap(row => {
          const excerpt =
            typeof row.content === 'string'
              ? parseMedicalDocumentExcerpt(row.content)
              : undefined;
          return excerpt ? [excerpt] : [];
        });
        expect(documentRows).toHaveLength(mixed ? 2 : 1);
        expect(
          documentRows.find(row => row.title === document.title),
        ).toMatchObject({
          title: document.title,
          examDate: mode === 'confirmed' ? confirmedDate : null,
          lines: expect.arrayContaining(['공복혈당 101 mg/dL']),
        });
        if (mixed)
          expect(
            documentRows.find(row => row.title === knownTitle),
          ).toMatchObject({
            examDate: confirmedDate,
          });
        expect(wire.instructions).toMatch(/exam date|exam dates/iu);
      }
      if (wires.length === 2) {
        expect(wires[1]!.prompt).toBe(wires[0]!.prompt);
        expect(wires[1]!.instructions).toContain(
          'Do not assert an unconfirmed exam date.',
        );
        expect(JSON.stringify(wires[1])).not.toContain(bad);
      }
      if (repeatError) {
        expect(outcome.status).not.toBe('answer');
        expect(saved?.possibilityOriginal).toBeUndefined();
      } else {
        expect(outcome).toMatchObject({ status: 'answer' });
        expect(saved?.possibilityConsultedSources).toMatchObject({
          version: 1,
        });
        expect(saved?.answer).toContain(correct);
        expect(
          saved?.citations?.some(citation => citation.sourceId === document.id),
        ).toBe(true);
      }
    } finally {
      controller.abort();
      f.close();
    }
  },
);
