import { streamFromComplete } from '../../../aiFeatures/integration/testSupport/streamFromComplete';
import type { EvidenceSearchRequest } from '@orot/agent-runtime';
import { AppleFoundationModelsProvider } from '@orot/provider-apple';
import { FakeNativeBridge } from '../../../../../../packages/provider-apple/__tests__/providerTestSupport';
import { parseHealthContextToolInput } from '../../../conversationTools/healthContextToolInput';
import { healthContextToolDefinition } from '../../../conversationTools/healthContextToolDefinition';
import { serializeAppleRequest } from '../../../providers/apple/serializeRequest';
import {
  appleVisitPeriodCases,
  correctedVisitPeriodCases,
} from '../testSupport/appleVisitPeriodCases';
import { modelResponseFixture } from '../testSupport/modelResponseFixture';
import {
  makeProvider,
  preparedContext,
  selectedOption,
  successfulOutputs,
} from '../testSupport/workflowFixtures';
import { runVisitQuestionWorkflow } from '../workflow';

test('Visit uses the shared bounded health definition before native adaptation', () => {
  expect(healthContextToolDefinition('visit')).toEqual(
    healthContextToolDefinition('disease'),
  );
});

test.each(appleVisitPeriodCases)(
  'Visit native period callback: %s',
  async (_name, apple, args, parsedPeriod) => {
    const original = preparedContext();
    const search = jest.fn(async (_request: EvidenceSearchRequest) => ({
      items: [original.supplementalEvidence],
      coverage: [
        {
          sourceKind: 'personal_record' as const,
          searchedSourceIds: [original.supplementalEvidence.sourceId],
          gaps: [],
          truncated: false,
          resultLimit: 1,
          returnedCount: 1,
        },
      ],
      conflicts: [],
    }));
    const prepared = {
      ...original,
      healthContextTool: {
        ...healthContextToolDefinition('visit'),
        parseInput: (value: unknown) =>
          parseHealthContextToolInput(value, false),
        search,
      },
    };
    const outputs = successfulOutputs(
      original.initialEvidence,
      original.supplementalEvidence,
    );
    outputs[0] = JSON.stringify({
      text: '',
      toolCalls: [
        {
          id: 'synthetic-period-callback',
          name: 'local-health-context',
          arguments: { ...args, topics: ['sleep'], detail: 'weekly' },
        },
      ],
      finishReason: 'tool_calls',
    });
    const native = new FakeNativeBridge();
    let nextOutput = 0;
    let readiness = 0;
    const generate = jest.fn(
      async (request: Parameters<FakeNativeBridge['generate']>[0]) => {
        const decides = request.messages.some(
          message =>
            message.role === 'system' &&
            typeof message.content === 'string' &&
            message.content.includes('"decision":"ready_to_finalize"'),
        );
        if (decides) {
          readiness += 1;
          return modelResponseFixture(
            JSON.stringify({
              text: JSON.stringify({ decision: 'ready_to_finalize' }),
              toolCalls: [],
              finishReason: 'complete',
            }),
          );
        }
        return modelResponseFixture(outputs[nextOutput++] ?? '');
      },
    );
    native.generate = generate;
    streamFromComplete(native);
    const ordinary = makeProvider(outputs);
    const provider = apple
      ? new AppleFoundationModelsProvider(native)
      : ordinary.provider;
    const { selection, option } = selectedOption(provider, 'on-device');
    const result = await runVisitQuestionWorkflow({
      prepared,
      selection,
      providerOptions: [option],
    });
    expect(original.searchEvidence).not.toHaveBeenCalled();
    if (_name === 'Apple canonical offset') {
      const first = generate.mock.calls[0]![0];
      const nativeTool = serializeAppleRequest(first).nativeTools.find(
        tool => tool.name === 'local-health-context',
      );
      expect(nativeTool?.description).toContain(
        'Never send days or window at the top level.',
      );
      expect(nativeTool?.description).toContain(
        'period {mode:"relative",days:7}',
      );
      expect(nativeTool?.description).not.toContain(
        'Specify positive calendar days or an explicit window',
      );
      const parameters = nativeTool?.parameters;
      if (parameters?.kind !== 'object')
        throw Error('Missing Visit tool schema');
      expect(JSON.stringify(parameters)).not.toContain('visitIsoInstant');
      expect(parameters.properties.map(property => property.name)).toEqual([
        'period',
        'topics',
        'detail',
        'numeric',
      ]);
      expect(parameters.properties[3]).toMatchObject({
        name: 'numeric',
        optional: true,
        schema: { kind: 'object' },
      });
      const period = parameters.properties[0];
      expect(period?.optional).toBe(true);
      if (period?.schema.kind !== 'union')
        throw Error('Missing exclusive Visit period schema');
      expect(period.schema.choices).toMatchObject([
        {
          kind: 'object',
          properties: [
            { name: 'mode', optional: false, schema: { values: ['relative'] } },
            {
              name: 'days',
              optional: false,
              schema: { kind: 'integer', minimum: 1 },
            },
          ],
        },
        {
          kind: 'object',
          properties: [
            { name: 'mode', optional: false, schema: { values: ['explicit'] } },
            {
              name: 'window',
              optional: false,
              schema: {
                kind: 'object',
                properties: [
                  {
                    name: 'fromInclusive',
                    optional: false,
                    schema: { kind: 'string' },
                  },
                  {
                    name: 'toExclusive',
                    optional: false,
                    schema: { kind: 'string' },
                  },
                  {
                    name: 'timeZone',
                    optional: false,
                    schema: { kind: 'string' },
                  },
                ],
              },
            },
          ],
        },
      ]);
    }
    if (!apple) {
      const tool = ordinary.requests[0]?.tools?.find(
        candidate => candidate.name === 'local-health-context',
      );
      expect(tool?.description).toBe(
        healthContextToolDefinition('visit').description,
      );
    }
    if (!parsedPeriod) {
      // The scripted reply to the one correction holds no read either.
      const corrected = correctedVisitPeriodCases.has(_name);
      expect(result.status).toBe(corrected ? 'unavailable' : 'rejected_output');
      expect(search).not.toHaveBeenCalled();
      expect(readiness).toBe(0);
      expect(
        apple ? generate.mock.calls.length : ordinary.requests.length,
      ).toBe(corrected ? 2 : 1);
      return;
    }
    expect(result.status).toBe('ready');
    if (apple) {
      expect(nextOutput).toBe(2);
      expect(readiness).toBeLessThanOrEqual(1);
      expect(generate).toHaveBeenCalledTimes(2 + readiness);
      const continuation = serializeAppleRequest(generate.mock.calls[1]![0]);
      if (readiness) {
        const final = serializeAppleRequest(generate.mock.calls[2]![0]);
        expect(final.nativeTools).toEqual([]);
        expect(final.nativeToolCalls).toEqual([]);
        expect(final.nativeToolResults).toEqual([]);
      }
      // A portable readiness-only stage deliberately excludes completed callbacks.
      if (readiness && continuation.nativeTools.length === 0) {
        expect(continuation.nativeToolCalls).toEqual([]);
        expect(continuation.nativeToolResults).toEqual([]);
      } else {
        expect(continuation.nativeToolCalls).toEqual([
          {
            id: 'synthetic-period-callback',
            name: 'local-health-context',
            arguments: { ...args, topics: ['sleep'], detail: 'weekly' },
          },
        ]);
        expect(continuation.nativeToolResults).toEqual([
          expect.objectContaining({ toolCallId: 'synthetic-period-callback' }),
        ]);
      }
    } else {
      expect(ordinary.requests).toHaveLength(2);
    }
    expect(search).toHaveBeenCalledTimes(1);
    expect(search).toHaveBeenCalledWith(
      expect.objectContaining({
        input: {
          ...parsedPeriod,
          topics: ['sleep'],
          detail: 'weekly',
        },
      }),
    );
    if (result.status === 'ready')
      expect(result.questions[0]?.citations).toEqual([
        original.supplementalEvidence,
      ]);
  },
);
