import { runMultiAgentWorkflow } from '@orot/agent-runtime';
import { routes, type Route } from '../testSupport/periodLookupTransport';
import {
  periodLookupWorkflow,
  proposal,
  question,
} from '../testSupport/periodLookupWorkflow';

function checkDeclaration(route: Route, wire: unknown) {
  if (route === 'Apple Intelligence' || route === 'Private Cloud Compute') {
    const path = 'nativeTools.0.parameters.properties.0';
    expect(wire).toHaveProperty(path + '.name', 'period');
    const choices = path + '.schema.choices';
    expect(wire).toHaveProperty(choices + '.0.properties.0.schema.values', [
      'duration',
    ]);
    expect(wire).toHaveProperty(choices + '.1.properties.0.schema.values', [
      'dates',
    ]);
    expect(wire).toHaveProperty(choices + '.1.properties.1.name', 'fixedDates');
    expect(wire).toHaveProperty(choices + '.0.properties.1.name', 'recent');
    expect(wire).toHaveProperty(
      choices + '.0.properties.1.schema.properties.0.schema',
      {
        kind: 'integer',
        minimum: 1,
      },
    );
    return;
  }
  const schemaPath = {
    ChatGPT: 'tools.0.parameters',
    Claude: 'tools.0.input_schema',
    Gemini: 'tools.0.functionDeclarations.0.parametersJsonSchema',
  }[route];
  const period = schemaPath + '.properties.period.anyOf';
  expect(wire).toHaveProperty(period + '.0.properties.mode.enum', ['duration']);
  expect(wire).toHaveProperty(period + '.1.properties.mode.enum', ['dates']);
  expect(wire).toHaveProperty(
    period + '.1.properties.fixedDates.type',
    'object',
  );
  expect(wire).toHaveProperty(
    period + '.0.properties.recent.properties.count',
    { type: 'integer' },
  );
  expect(wire).toHaveProperty(
    period + '.0.properties.recent.properties.unit.enum',
    ['days', 'weeks'],
  );
  expect(wire).not.toHaveProperty(schemaPath + '.properties.days');
  expect(wire).not.toHaveProperty(schemaPath + '.properties.window');
}

test.each(routes)(
  '%s corrects only the presentation of a two-week read',
  async route => {
    const { run, wires, search, readGrant } = periodLookupWorkflow(route);
    const result = await runMultiAgentWorkflow(run);
    expect(result).toMatchObject({
      status: 'result',
      checkpoint: { modelCalls: 3, toolCalls: 1 },
    });
    expect(search).toHaveBeenCalledTimes(1);
    expect(search.mock.calls[0]?.[0].input).toEqual({
      days: 14,
      topics: ['sleep'],
      detail: 'daily',
    });
    expect(wires()).toHaveLength(3);
    checkDeclaration(route, wires()[0]);
    checkDeclaration(route, wires()[1]);
    const [original, correction] = wires().map(wire => JSON.stringify(wire));
    expect(original).toContain('positive integer count and unit');
    expect(original).toContain(
      'Never compute date boundaries from the current date.',
    );
    expect(correction).toContain('Invalid lookup arguments.');
    expect(correction).toContain(question);
    expect(correction).not.toMatch(
      /private-invalid|private-id|private-history|answerKind/u,
    );
    expect(readGrant).toHaveBeenCalledTimes(
      run.execution.remoteProcessing ? 3 : 0,
    );
  },
);

test.each(routes)(
  '%s preserves the explicit exclusive end and time zone',
  async route => {
    const window = {
      fromInclusive: '2026-01-03T00:00:00+09:00',
      toExclusive: '2026-01-05T00:00:00+09:00',
      timeZone: 'Asia/Seoul',
    };
    const call = proposal({
      period: { mode: 'dates', fixedDates: window },
      topics: ['sleep'],
    });
    const { run, search } = periodLookupWorkflow(
      route,
      [call],
      '1월 3~4일 수면 기록을 보여 주세요.',
    );
    const result = await runMultiAgentWorkflow(run);
    expect(result).toMatchObject({
      status: 'result',
      checkpoint: { modelCalls: 2, toolCalls: 1 },
    });
    expect(search.mock.calls[0]?.[0].input).toEqual({
      window,
      topics: ['sleep'],
      detail: 'summary',
    });
  },
);

test.each(routes)(
  '%s rejects zero weeks in the app without a repair',
  async route => {
    const call = proposal({
      period: { mode: 'duration', recent: { count: 0, unit: 'weeks' } },
    });
    const { run, search, wires } = periodLookupWorkflow(route, [call]);
    const result = await runMultiAgentWorkflow(run);
    expect(result.status).toBe('invalid_output');
    expect(wires()).toHaveLength(1);
    expect(search).not.toHaveBeenCalled();
  },
);
