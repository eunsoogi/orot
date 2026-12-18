import { fireEvent, render, screen } from '@testing-library/react-native';
import { finishRagConversation } from '../../aiFeatures/integration/finishRagConversation';
import { runRagConversationTurn } from '../../ragConversation/service';
import { serializeAppleRequest } from '../../providers/apple/serializeRequest';
import { date } from '../../storage/testSupport/conversationHistoryDisplayFixture';
import { GeneratedReportContent } from '../GeneratedReportContent';
import { readConversationReportEvidence } from '../conversationReportEvidence';
import type { GeneratedReportCitationSelection } from '../types';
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

test.each([
  'complete',
  'one-correction',
  'typed-refusal',
  'foreign-tool-receipt',
  'pruned-document',
  'disclosed-document',
] as const)(
  'qualified app route controls actual generated material and exact readback (%s)',
  async mode => {
    const {
      f,
      prior,
      document,
      stock,
      controller,
      signal,
      database,
      owner,
      search,
      turnId,
      retention,
      bridge,
      options,
    } = await preparedConsultedRoute(mode);
    try {
      await retention.startRequest(options.question, signal);
      const outcome = await runRagConversationTurn(options, { signal });
      await finishRagConversation({
        outcome,
        retention: bridge,
        signal,
        publicSearch: { status: 'success' },
        continuation: false,
      });
      expect(search).toHaveBeenCalledTimes(1);
      const calls = stock.generate.mock.calls;
      // The fixed report is about this explicit run. Old dialogue or a photo
      // cannot influence either scout/tool decisions or the retained body.
      expect(JSON.stringify(calls)).not.toMatch(
        /stale-consulted-|stale-answer|priorDialogueOmitted|conversationPhotoContext/u,
      );
      expect(JSON.stringify(calls[0]?.[0])).not.toContain(
        JSON.stringify(prior.evidenceId),
      );
      const [saved] = await f.storage.readSessionMany('selected', 0, [turnId]);
      if (mode === 'foreign-tool-receipt') {
        expect(calls).toHaveLength(2);
        expect(outcome.status).not.toBe('answer');
        expect(saved?.possibilityConsultedSources).toBeUndefined();
        return;
      }
      expect(calls).toHaveLength(
        document ? 6 : mode === 'one-correction' ? 5 : 4,
      );
      if (document) {
        expect(document.tool.search).toHaveBeenCalledTimes(1);
        expect(document.budgetSawDocument).toHaveBeenCalled();
        if (mode === 'pruned-document')
          expect(JSON.stringify(calls)).not.toContain(document.title);
        else expect(JSON.stringify(calls[4]?.[0])).toContain(document.title);
      }
      for (const [request] of calls.slice(document ? 5 : 3)) {
        const wire = serializeAppleRequest(request, 8192);
        expect(JSON.stringify(wire)).not.toMatch(/citations|evidenceIds/iu);
        expect(wire.prompt).not.toContain(JSON.stringify(f.item.evidenceId));
        expect(wire.prompt).not.toContain('searchedSourceIds');
        expect(wire.prompt).not.toContain(JSON.stringify(prior.evidenceId));
        expect(wire.prompt).not.toContain('"topic":"sleep"');
        expect(wire.instructions).not.toMatch(
          /source IDs|cite|tool|request_evidence|canRequestEvidence|consent|search|no initial evidence/iu,
        );
        expect(wire.instructions).toMatch(
          /clinician|tentative explanations|do not diagnose|do not invent/iu,
        );
        expect(wire.maxOutputTokens).toBe(1024);
        expect(wire.instructions.includes('Unsent optional material')).toBe(
          mode === 'pruned-document',
        );
        expect(wire.nativeTools).toHaveLength(0);
      }
      if (mode === 'one-correction') {
        const [first, corrected] = calls
          .slice(3)
          .map(([request]) => serializeAppleRequest(request, 8192));
        expect(first!.instructions).not.toContain(
          'Provide one complete response',
        );
        expect(corrected!.instructions).toBe(
          first!.instructions +
            '\nProvide one complete response matching the required shape. Preserve verified facts and uncertainty; do not add other fields.',
        );
        expect(corrected!.prompt).toBe(first!.prompt);
      }
      if (mode === 'typed-refusal') {
        expect(outcome).toMatchObject({
          status: 'failure',
          kind: 'provider_refused',
        });
        expect(saved?.possibilityConsultedSources).toBeUndefined();
        return;
      }
      expect(outcome.status).toBe('answer');
      expect(saved?.possibilityOriginal).toMatchObject({ version: 1 });
      expect(saved?.possibilityConsultedSources).toMatchObject({ version: 1 });
      expect(saved?.citations).toHaveLength(
        mode === 'disclosed-document' ? 2 : 1,
      );
      expect(saved?.citations?.[0]?.evidenceId).not.toBe(
        f.registry.resolve(prior)?.evidenceId,
      );
      if (document) {
        expect(
          saved?.sources.some(item => item.reference.sourceId === document.id),
        ).toBe(mode === 'disclosed-document');
        // Only the synthetic optional source is deleted. Its removal must not
        // retire the stored body or hide the exact retained observation source.
        await f.repository.delete('source_record', document.id);
      }
      const detail = await readConversationReportEvidence(
        database,
        {
          key: 'conversation:' + turnId,
          id: turnId,
          createdAt: date,
          origin: 'conversation',
          kind: 'possibilities',
          unavailable: false,
        },
        signal,
        { isCurrentDatabase: owner, retireSelection: jest.fn() },
      );
      if (mode === 'disclosed-document') {
        expect(detail).toBeNull();
        return;
      }
      if (!detail) throw Error('Missing the exact saved structured report.');
      const onOpenCitation = jest.fn();
      const mounted = await render(
        <GeneratedReportContent
          detail={detail}
          onOpenCitation={onOpenCitation}
        />,
      );
      try {
        expect(
          screen.getByRole('header', { name: '분석에 참고한 출처' }),
        ).toBeVisible();
        await fireEvent.press(
          screen.getByTestId('generated-report-source-citation-0'),
        );
        const selection = onOpenCitation.mock
          .calls[0]?.[0] as GeneratedReportCitationSelection;
        expect(selection.target).toMatchObject({
          sessionId: 'selected',
          turnId,
        });
        const actual = await f.storage.readSelectedArchivedCitation(
          'selected',
          0,
          turnId,
          date,
          selection.ordinal,
        );
        expect(actual?.reference).toEqual(saved?.citations?.[0]);
        expect(actual?.reference.evidenceId).not.toBe(f.item.evidenceId);
      } finally {
        await mounted.unmount();
      }
    } finally {
      controller.abort();
      f.close();
    }
  },
);
