import { createElement } from 'react';
import { render, screen } from '@testing-library/react-native';
import type {
  ExecutionConsentPort,
  OutboundProcessingRequest,
} from '@orot/agent-runtime';
import {
  providerSuccess,
  type LanguageModelRequest,
} from '@orot/model-runtime';
import {
  APPLE_PCC_MODEL_ID,
  APPLE_PCC_PROVIDER_ID,
} from '../../providers/selection/privateCloudCompute';
import { source } from '../../transcription/testSupport/transcriptEvidenceServiceFixtures';
import RecordingLibraryPanel from '../RecordingLibraryPanel';
import { createRecordingLibraryService } from '../recordingLibraryService';
import { subscribeRecordingTitleCommitted } from '../recordingTitleCommit';
import { createRecordingTitleGeneration } from '../recordingTitleGeneration';
import {
  buildRemoteTitleResolution,
  seedRecordingTitleDatabase,
} from '../testSupport/recordingTitleSqliteFixture';

test.each([
  [APPLE_PCC_PROVIDER_ID, APPLE_PCC_MODEL_ID, 'Apple Private Cloud Compute'],
  ['openai', 'gpt-5.4-mini', 'OpenAI'],
  ['chatgpt-plan:synthetic', 'gpt-5.4', 'ChatGPT'],
  ['anthropic-api', 'claude-sonnet-4-6', 'Anthropic Claude API'],
  ['gemini-api', 'gemini-2.5-flash', 'Google Gemini API'],
] as const)(
  'authorized remote conversation model proposes and saves recording title: %s',
  async (providerId, modelId, recipient) => {
    const committed = jest.fn();
    const unsubscribe = subscribeRecordingTitleCommitted(committed);
    const { connection, repo } = await seedRecordingTitleDatabase();
    try {
      let authorizedRequest: OutboundProcessingRequest | undefined;
      const consent: ExecutionConsentPort = {
        authorize: jest.fn(async request => {
          authorizedRequest = request;
          return 'authorized';
        }),
        isAuthorizationCurrent: () => true,
        subscribeAuthorizationInvalidation: () => () => {},
      };
      const generate = jest.fn(async (request: LanguageModelRequest) => {
        const wire = JSON.stringify(request);
        expect(wire).toContain('Synthetic topic 3');
        expect(wire).not.toContain(source.id);
        expect(wire).not.toContain(source.title);
        expect(request.tools).toBeUndefined();
        return providerSuccess({
          text: JSON.stringify({ title: '외부 모델 상담 제목' }),
          toolCalls: [],
          finishReason: 'complete' as const,
        });
      });
      const resolution = buildRemoteTitleResolution(
        providerId,
        modelId,
        recipient,
        generate,
      );
      const start = createRecordingTitleGeneration({
        readSelection: async () => ({ providerId, modelId }),
        watchSelection: () => ({
          isCurrent: () => true,
          subscribe: () => () => {},
        }),
        storage: async () => ({
          openLocalAgentMemoryDatabase: async () => connection.database,
          isCurrentLocalAgentMemoryDatabase: db => db === connection.database,
        }),
        resolve: async () => resolution,
      });
      const proposal = await start(
        source.id,
        new AbortController().signal,
        () => true,
        true,
        consent,
      );
      expect(authorizedRequest).toMatchObject({
        providerId,
        modelId,
        recipient,
        remoteProcessing: true,
        allowedScope: {
          sourceKinds: ['personal_record'],
          sourceIds: [source.id],
        },
        consentScope: {
          purpose: 'encounter_transcript_review',
          dataCategories: ['selected_recording_transcript'],
          policyVersion: 'single-recording-v1',
        },
      });
      expect(proposal?.title).toBe('외부 모델 상담 제목');
      expect(generate).toHaveBeenCalledTimes(1);
      expect((await repo.get('source_record', source.id))?.title).toBe(
        source.title,
      );
      expect(await proposal?.save()).toBe(true);
      expect(committed).toHaveBeenCalledWith(source.id);
      expect((await repo.get('source_record', source.id))?.title).toBe(
        '외부 모델 상담 제목',
      );
      const service = createRecordingLibraryService({
        loadRepository: async () => repo,
        audioDeletion: {
          reconcile: async () => {},
          stage: async () => {},
          restore: async () => {},
          commit: async () => {},
        },
      });
      const list = await render(
        createElement(RecordingLibraryPanel, { service }),
      );
      expect(await screen.findByText('외부 모델 상담 제목')).toBeVisible();
      list.unmount();
    } finally {
      unsubscribe();
      connection.close();
    }
  },
);
