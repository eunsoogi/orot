import { providerSuccess } from '@orot/model-runtime';
import { publicResponse } from '../../aiFeatures/integration/testSupport/publicWebEvidenceTestSupport';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AccessibilityInfo, AppState, NativeModules } from 'react-native';
import { t } from '../../i18n';
import { createConversationSessions } from '../conversationSessions';
import {
  first,
  second,
  prompt,
  PublicTranscript,
  publicPlanTurn,
} from '../testSupport/publicPlanTurn';
const disclaimer = t('externalMedicalEvidence.answer.publicWebDisclaimer');
const scenarios = [
  'valid',
  'missing frames',
  'wrong order',
  'unknown citation',
] as const;
test.each(scenarios)(
  'stock consented web search and ChatGPT Plan terminal result: %s',
  async mode => {
    const oldPhase = AppState.currentState;
    const oldDiagnostic = NativeModules.OrotProviderDiagnostics;
    const report = jest.fn();
    NativeModules.OrotProviderDiagnostics = { enabled: true, report };
    AppState.currentState = 'active';
    const motion = jest
      .spyOn(AccessibilityInfo, 'isReduceMotionEnabled')
      .mockResolvedValue(true);
    const { send, webSetup, web, plans, local } = publicPlanTurn(mode);
    const store = createConversationSessions();
    try {
      const ui = await render(<PublicTranscript store={store} />);
      try {
        await act(async () => {
          store.setDraft(1, prompt);
          await store.send(1, send);
        });
        const plan = plans[0];
        const evidence = web.snapshot().references[0];
        if (!plan || !evidence)
          throw new Error('Expected public result and model request');
        expect(webSetup.search).toHaveBeenCalledTimes(1);
        expect(webSetup.authorize).toHaveBeenCalledWith(
          expect.objectContaining({
            consentScope: expect.objectContaining({
              purpose: 'public_web_search',
            }),
          }),
        );
        expect(local.generate).not.toHaveBeenCalled();
        expect(JSON.stringify(plan.requests[0]?.messages)).toContain(
          'a2uiFrames',
        );
        expect(plan.requests[0]).not.toHaveProperty('responseFormat');
        const publicDecisions = report.mock.calls.filter(
          calls =>
            calls[1] === 'conversation_a2ui_public_proposal' ||
            calls[1] === 'conversation_a2ui_public_publication',
        );
        if (mode !== 'unknown citation') {
          expect(publicDecisions).toEqual([
            [
              'rag',
              'conversation_a2ui_public_proposal',
              mode === 'valid'
                ? 'a2ui_admitted'
                : mode === 'missing frames'
                  ? 'a2ui_no_frames'
                  : 'a2ui_invalid_frames',
            ],
            [
              'rag',
              'conversation_a2ui_public_publication',
              mode === 'valid' ? 'a2ui_published' : 'a2ui_no_proposal',
            ],
          ]);
        } else {
          expect(
            publicDecisions.some(call => call[2] === 'a2ui_published'),
          ).toBe(false);
        }
        const last = store.getSnapshot().sessions[0]?.messages.at(-1);
        if (mode === 'unknown citation') {
          expect(last?.citations ?? []).toEqual([]);
          expect(last?.a2uiPresentation).toBeUndefined();
          return;
        }
        expect(last?.citations?.map(item => item.evidenceId)).toEqual([
          evidence.evidenceId,
        ]);
        expect(last?.content).toContain(disclaimer);
        const receipt = report.mock.calls.find(
          call => call[1] === 'conversation_a2ui_plan_envelope',
        );
        expect(receipt?.[2]).toBe(
          mode === 'missing frames' ? 'absent' : 'present',
        );
        if (mode !== 'valid') {
          expect(last?.a2uiPresentation).toBeUndefined();
          expect(screen.queryByRole('tab', { name: '실내' })).toBeNull();
          return;
        }
        expect(last?.a2uiPresentation).toBeDefined();
        expect(screen.getByRole('tab', { name: '실내' })).toBeVisible();
        for (const item of first.slice(1))
          expect(screen.getByText(item)).toBeVisible();
        expect(screen.queryByText('모자')).toBeNull();
        expect(screen.getByText(disclaimer)).toBeVisible();
        await fireEvent.press(screen.getByRole('tab', { name: '야외' }));
        for (const item of second.slice(1))
          expect(screen.getByText(item)).toBeVisible();
        expect(screen.queryByText('물병')).toBeNull();
        expect(screen.getByText(disclaimer)).toBeVisible();
        expect(plan.requests).toHaveLength(1);
      } finally {
        await ui.unmount();
      }
    } finally {
      store.dispose();
      motion.mockRestore();
      AppState.currentState = oldPhase;
      NativeModules.OrotProviderDiagnostics = oldDiagnostic;
    }
  },
);

test('a cancelled public search cannot replace the next surface or its citation in the same session', async () => {
  const { send, webSetup, web, plans, statuses, local } =
    publicPlanTurn('valid');
  const store = createConversationSessions();
  const phase = AppState.currentState;
  AppState.currentState = 'active';
  const motion = jest
    .spyOn(AccessibilityInfo, 'isReduceMotionEnabled')
    .mockResolvedValue(true);
  // Deliberately ignore abort at the provider boundary until the replacement tab is selected.
  let release!: () => void;
  const gate = new Promise<void>(resolve => {
    release = resolve;
  });
  let started!: () => void;
  const dispatched = new Promise<void>(resolve => {
    started = resolve;
  });
  webSetup.search.mockImplementationOnce(async () => {
    started();
    await gate;
    return providerSuccess({
      ...publicResponse,
      text: 'Superseded result',
      citations: [{ title: 'Old source', url: 'https://example.org/old' }],
    });
  });
  try {
    const ui = await render(<PublicTranscript store={store} />);
    try {
      await act(async () => {
        store.setDraft(1, '수면 관련 자료를 찾아 줘.');
        const original = store.send(1, send);
        await dispatched;
        store.cancel(1);
        await original;
      });
      expect(statuses).toEqual(['cancelled']);
      expect(webSetup.search.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
      expect(plans).toHaveLength(0);
      await act(async () => {
        store.setDraft(1, prompt);
        await store.send(1, send);
      });
      const messages = () => store.getSnapshot().sessions[0]?.messages;
      const completed = JSON.stringify(messages());
      const last = messages()?.at(-1);
      expect(last?.a2uiPresentation).toBeDefined();
      expect(last?.citations?.map(item => item.evidenceId)).toEqual([
        'web-result-2',
      ]);
      const sources = web.snapshot();
      expect(sources.references.map(item => item.evidenceId)).toEqual([
        'web-result-2',
      ]);
      await fireEvent.press(screen.getByRole('tab', { name: '야외' }));
      expect(screen.getByText('모자')).toBeVisible();
      await act(async () => {
        release();
        await webSetup.search.mock.results[0]?.value;
      });
      expect(JSON.stringify(messages())).toBe(completed);
      expect(web.snapshot()).toEqual(sources);
      expect(screen.getByText('모자')).toBeVisible();
      expect(screen.queryByText('물병')).toBeNull();
      expect(statuses).toEqual(['cancelled', 'success']);
      expect(webSetup.search).toHaveBeenCalledTimes(2);
      expect(plans).toHaveLength(1);
      expect(plans[0]?.requests).toHaveLength(1);
      expect(local.generate).not.toHaveBeenCalled();
    } finally {
      await ui.unmount();
    }
  } finally {
    release();
    store.dispose();
    motion.mockRestore();
    AppState.currentState = phase;
  }
});
