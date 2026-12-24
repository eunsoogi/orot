import type { LanguageModelProvider } from '@orot/model-runtime';
import { runMultiAgentWorkflow } from '../src';
import { fixture, response } from './taskCorrectionFixture';

describe('an app-owned report corrected until it stops advancing', () => {
  const report = (generate: LanguageModelProvider['generate'], correctUntilUnchanged = true) => {
    const options = fixture(generate);
    return {
      ...options,
      execution: {
        ...options.execution,
        budget: { ...options.execution.budget, executionLimits: 'unbounded' as const },
      },
      task: {
        ...options.task,
        ...(correctUntilUnchanged && { correctUntilUnchanged: true as const }),
        validateResult: (value: unknown) =>
          value === 'valid'
            ? { status: 'valid' as const, value: 'valid' }
            : { status: 'invalid' as const, reason: String(value).split(' ')[0]! },
        correctionInstructionForInvalidResult: (reason: string) => 'Correct the ' + reason,
      },
    };
  };
  const answers = (...values: string[]) => {
    const generate = jest.fn();
    for (const value of values) generate.mockResolvedValueOnce(response(value));
    return generate;
  };

  test('finishes after more corrections than the former single one', async () => {
    const generate = answers('dates', 'units', 'headings', 'length', 'valid');
    const result = await runMultiAgentWorkflow(report(generate));
    expect(result).toMatchObject({ status: 'result', value: 'valid' });
    expect(result.checkpoint.modelCalls).toBe(5);
    expect(generate).toHaveBeenCalledTimes(5);
    // Each request corrects the latest answer, not an earlier rejection.
    expect(generate.mock.calls[4]![0].messages.at(-1).content).toBe('Correct the length');
    expect(JSON.stringify(generate.mock.calls[4]![0])).not.toContain('Correct the units');
  });

  test.each([
    ['the same reason in other words', ['dates one', 'units', 'dates two', 'valid'], 3],
    ['the same answer', ['dates', 'dates', 'valid'], 2],
  ])('stops without another request on %s', async (_, values, calls) => {
    const generate = answers(...values);
    const result = await runMultiAgentWorkflow(report(generate));
    expect(result.status).toBe('invalid_output');
    expect(generate).toHaveBeenCalledTimes(calls);
  });

  test('other tasks keep their single correction', async () => {
    const generate = answers('dates', 'units', 'valid');
    const result = await runMultiAgentWorkflow(report(generate, false));
    expect(result.status).toBe('invalid_output');
    expect(generate).toHaveBeenCalledTimes(2);
  });
});
