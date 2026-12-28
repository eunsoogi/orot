import type { JsonObject, LanguageModelRequest } from '@orot/model-runtime';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { appDataReads } from '../../../conversationTools/appDataReads';
import {
  healthNumericObjectToolSchema,
  healthNumericToolSchema,
} from '../../../healthEvidence/healthContext/numericRequest';
import { reportObservation } from '../testSupport/dailyReportFailureStageFixtures';
import { dailyReportTaskToolsFixture } from '../testSupport/dailyReportTaskToolsFixture';

import {
  numericProbeScope as scope,
  numericProbeCases as cases,
  containsNumericFact,
  outsideNumericProbeId,
} from '../testSupport/dailyNumericAdmissionFixture';

describe.each([false, true] as const)(
  'Daily common numeric admission (remote=%s)',
  remote => {
    test.each(cases)('$name', async scenario => {
      const connection = openSqliteTestDatabase(':memory:');
      try {
        const { provider, tools, graph, run, auth } =
          await dailyReportTaskToolsFixture(connection.database, remote, true);
        const requests: LanguageModelRequest[] = [];
        const heartIndex = graph.evidence.facts.findIndex(({ evidenceIds }) =>
          evidenceIds.some(id =>
            graph.evidence.sourcesByAlias
              .get(id)
              ?.some(row => row.recordId === reportObservation.id),
          ),
        );
        if (heartIndex < 0)
          throw new Error('Missing exact synthetic measurement');
        const tool = tools.find(value => value.id === appDataReads.health);
        if (!tool) throw new Error('Missing real Daily health reader');
        if (scenario.name === 'absent') {
          const structured = healthNumericObjectToolSchema();
          expect(tool.inputSchema).toMatchObject({
            properties: { numeric: structured },
          });
          const properties = tool.nativeToolInputSchema?.properties;
          if (
            !properties ||
            typeof properties !== 'object' ||
            Array.isArray(properties) ||
            !('numeric' in properties)
          )
            throw new Error('Missing actual native health declaration');
          const numeric = properties.numeric;
          if (
            !numeric ||
            typeof numeric !== 'object' ||
            Array.isArray(numeric) ||
            !('anyOf' in numeric) ||
            !('description' in numeric)
          )
            throw new Error('Missing actual native numeric declaration');
          const choice = { ...structured };
          Reflect.deleteProperty(choice, 'description');
          expect(numeric.anyOf).toEqual([choice, healthNumericToolSchema()]);
          expect(numeric.description).toContain('Omit numeric unless');
        }
        const read = jest.fn(tool.search.bind(tool));
        let terminal = 0;
        const generate = jest
          .spyOn(provider, 'generate')
          .mockImplementation(async wire => {
            requests.push(wire);
            const hasReceipt = wire.messages.some(
              message => message.role === 'tool',
            );
            if (hasReceipt) {
              terminal++;
              return {
                ok: true,
                value: {
                  text: JSON.stringify({
                    type: 'result',
                    value: { indexes: [heartIndex] },
                  }),
                  finishReason: 'complete',
                  toolCalls: [],
                },
              };
            }
            return {
              ok: true,
              value: {
                text: '',
                finishReason: 'tool_calls',
                toolCalls: [
                  {
                    id:
                      requests.length === 1
                        ? 'first-health'
                        : 'corrected-health',
                    name: appDataReads.health,
                    arguments: (requests.length === 1
                      ? scenario.initial
                      : scenario.corrected) as unknown as JsonObject,
                  },
                ],
              },
            };
          });
        const outcome = await run(
          tools.map(value =>
            value === tool ? { ...value, search: read } : value,
          ),
        );
        if (!scenario.accept) {
          expect(outcome?.status).not.toBe('result');
          expect(read).not.toHaveBeenCalled();
          expect(terminal).toBe(0);
          expect(generate.mock.calls.length).toBeLessThanOrEqual(2);
          return;
        }
        expect(outcome?.status).toBe('result');
        expect(read).toHaveBeenCalledTimes(1);
        expect(terminal).toBe(1);
        expect(read.mock.calls[0]?.[0].input).toMatchObject(scope);
        const received = requests
          .at(-1)
          ?.messages.find(message => message.role === 'tool');
        if (received?.role !== 'tool')
          throw new Error('Missing actual admitted tool receipt');
        expect(JSON.stringify(received.result)).not.toContain(
          outsideNumericProbeId,
        );
        if ('numeric' in scenario) {
          expect(containsNumericFact(received.result, scenario.numeric)).toBe(
            true,
          );
        }
        if (scenario.name.startsWith('optional-empty')) {
          expect(requests).toHaveLength(3);
          expect(requests[1]?.toolChoice).toBe('required');
          expect(requests[1]?.messages).toEqual([
            expect.objectContaining({ role: 'system' }),
            { role: 'user', content: 'Generate the Daily report.' },
          ]);
          expect(read.mock.calls[0]?.[0].input).not.toHaveProperty('numeric');
        }
        if (remote)
          expect(auth).toHaveBeenCalledTimes(generate.mock.calls.length);
        if (outcome?.status !== 'result')
          throw new Error('Missing checked result');
        const citations = outcome.citations.flatMap(
          citation =>
            graph.evidence.sourcesByAlias.get(citation.evidenceId) ?? [],
        );
        expect(citations.map(row => row.recordId)).not.toContain(
          outsideNumericProbeId,
        );
        expect(citations).toContainEqual(
          expect.objectContaining({ recordId: reportObservation.id }),
        );
      } finally {
        connection.close();
      }
    });
  },
);
