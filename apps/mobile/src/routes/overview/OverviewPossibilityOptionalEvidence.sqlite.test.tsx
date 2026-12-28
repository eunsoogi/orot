import './testSupport/OverviewConversationSurface.testHarness';
import '../../../test-support/mocks/conversationExecution';
import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AppState } from 'react-native';
import { providerSuccess } from '@orot/model-runtime';
import { runMultiAgentWorkflow } from '@orot/agent-runtime';
import { healthContextFixture } from '../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';
import { runWithDiseaseConversationPhotos } from '../../aiFeatures/integration/diseaseConversationEvidence';
import { t } from '../../i18n';
import { workflowUnavailableDiagnostic } from '../../providers/workflowUnavailableDiagnostic';
import { conversationExecutionDiagnostics } from '../../ragConversation/conversationExecutionDiagnostics';
import { getRagConversationFailureCopy } from '../../ragConversation/copy';
import { canonicalPossibilityFixture } from '../../ragConversation/testSupport/semanticPossibilityBookmarkFixture';
import { createConversationSessions } from '../../ragConversation/conversationSessions';
import { registerOverviewNativeSceneFixture } from './testSupport/overviewNativeSceneFixture';
import {
  installProtection,
  now,
  openFixture,
} from './testSupport/overviewPossibilityFixture';
import {
  failingExternalEvidenceTool,
  MountedPossibilitySurface,
  type PossibilitySurfaceSend,
} from './testSupport/possibilityErrorSurfaceFixture';
import type { PhotoSelection } from '../../agent/execution/analysisPhotoAuthorization';

registerOverviewNativeSceneFixture();

describe('Disease Possibility optional evidence fallback and cross-model consistency', () => {
  const originalAppState = AppState.currentState;
  beforeEach(() => {
    AppState.currentState = 'active';
  });
  afterEach(() => {
    AppState.currentState = originalAppState;
  });

  test('continues with text records and a limitation notice when optional photo reading fails', async () => {
    const photoModule = require('../../healthEvidence/conversationPhotoAnalysis');
    const spy = jest
      .spyOn(photoModule, 'runWithConversationPhotos')
      .mockRejectedValueOnce(
        new Error('Synthetic optional photo archive read failure'),
      );
    const controller = new AbortController();
    const runText = jest.fn(async (_photos, notices) => ({
      status: 'answer' as const,
      answer: 'Supported text-only report',
      citations: [],
      notices,
    }));
    try {
      const result = await runWithDiseaseConversationPhotos({
        selected: {} as PhotoSelection,
        signal: controller.signal,
        run: runText,
        stale: value => value,
      });
      expect(runText).toHaveBeenCalledTimes(1);
      expect(result.status).toBe('answer');
      expect(result.notices).toContain(
        t('ragConversation.possibilityPhotoUnavailable'),
      );
    } finally {
      spy.mockRestore();
    }
  });

  test('continues from valid personal evidence when an optional external tool fails and preserves staged diagnostics', async () => {
    const f = await healthContextFixture();
    try {
      const canonical = canonicalPossibilityFixture(f.item.evidenceId);
      const externalTool = failingExternalEvidenceTool();
      let turn = 0;
      const generate = jest.fn(async () => {
        turn += 1;
        if (turn === 1)
          return providerSuccess({
            text: '',
            finishReason: 'tool_calls' as const,
            toolCalls: [
              {
                id: 'call-ext-1',
                name: 'external-literature-search',
                arguments: { query: 'synthetic symptom' },
              },
            ],
          });
        return providerSuccess({
          text: JSON.stringify({
            type: 'result',
            value: { summary: 'Supported answer from personal evidence' },
            citations: [],
          }),
          finishReason: 'complete' as const,
          toolCalls: [],
        });
      });
      const outcome = await runMultiAgentWorkflow(
        {
          ...canonical.options.workflow,
          request: t('conversationIntent.possibilities'),
          initialEvidence: {
            items: [f.item],
            coverage: [
              {
                sourceKind: 'personal_record',
                searchedSourceIds: [f.item.sourceId],
                returnedCount: 1,
                resultLimit: 1,
                gaps: [],
                truncated: false,
              },
            ],
            conflicts: [],
          },
          task: {
            taskType: 'possibility-optional-external-fallback',
            taskVersion: '1',
            systemPrompt: 'Answer from valid personal evidence.',
            resultSchema: { type: 'object' },
            allowOptionalExternalFallback: true,
            allowUnofferedToolRecovery: true,
            isEvidenceIndependentResult: () => true,
            createMessages: () => [
              { role: 'user', content: t('conversationIntent.possibilities') },
            ],
            validateResult: value => ({
              status: 'valid',
              value: value as never,
            }),
          },
          provider: {
            ...canonical.options.workflow.provider,
            capabilities: {
              ...canonical.options.workflow.provider.capabilities,
              toolCalling: true,
            },
            generate,
          },
          tools: [externalTool],
          revalidateEvidence: (refs, sig) =>
            f.registry.revalidateEvidence(refs, sig),
          execution: {
            ...canonical.options.workflow.execution,
            providerId: 'sample',
            modelId: 'sample',
            allowedScope: {
              sourceKinds: ['personal_record', 'external_medical'],
            },
          },
        },
        { signal: new AbortController().signal },
      );

      expect(externalTool.search).toHaveBeenCalledTimes(1);
      expect(outcome).toMatchObject({ status: 'result' });
      expect(
        workflowUnavailableDiagnostic(
          'The previous staged read did not release its native producer.',
        ),
      ).toBe('workflow_staged_callback_drain_failed');
      expect(
        workflowUnavailableDiagnostic(
          'The approved local report read is unavailable.',
        ),
      ).toBe('workflow_initial_read_unavailable');
    } finally {
      f.close();
    }
  });

  test.each([
    ['apple-on-device', 'apple', 'apple-foundation-default'],
    ['apple-pcc', 'apple-pcc', 'apple-pcc-default'],
    ['chatgpt', 'openai-chatgpt', 'gpt-5'],
    ['claude', 'anthropic', 'claude-sonnet'],
    ['gemini', 'gemini', 'gemini-2.5-pro'],
  ] as const)(
    'applies identical consent fail-closed and inline error rules across model types (%s)',
    async (_label, providerId, modelId) => {
      installProtection(true);
      const f = await healthContextFixture();
      const api = await openFixture(f);
      api.continuous.modelId = modelId;
      const store = createConversationSessions({
        ...api.sessionOptions(false),
        continuousSession: async () => ({
          id: 'selected',
          version: 0,
          updatedAt: now,
          model: { providerId, modelId },
        }),
      });
      const send: PossibilitySurfaceSend = jest.fn(async () => ({
        status: 'failure' as const,
        kind: 'consent_required' as const,
      }));
      let view: Awaited<ReturnType<typeof render>> | undefined;
      try {
        const id = await store.attachExisting('selected', 0, now);
        if (id === undefined) throw new Error('Missing synthetic session');
        view = await render(
          <MountedPossibilitySurface
            store={store}
            send={send}
            openDatabase={api.openDatabase}
            database={api.database}
          />,
        );
        await fireEvent.press(
          await screen.findByTestId('overview-create-possibility'),
        );
        await waitFor(() => {
          const row = store.getSnapshot().sessions.find(s => s.id === id);
          expect(row?.busy).toBe(false);
          expect(row?.error).toBe(
            getRagConversationFailureCopy('consent_required'),
          );
        });
        expect((await api.storage.list('selected')).items).toEqual([]);
        expect(screen.getAllByTestId('rag-conversation-error')).toHaveLength(1);
        expect(
          JSON.stringify(conversationExecutionDiagnostics()),
        ).not.toContain(f.item.content);
      } finally {
        await view?.unmount();
        store.dispose();
        f.close();
      }
    },
  );
});
