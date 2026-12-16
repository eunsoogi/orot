import * as diagnostics from '../../../providers/diagnostics';

/** Observe only the dedicated Daily stages from the actual feature and SQLite fixture. */
export async function dailyProtectedTrace<T>(mode: string, result: Promise<T>) {
  const trace = jest.spyOn(diagnostics, 'providerDiagnostic');
  const finished = await result;
  const stages = trace.mock.calls
    .filter(
      ([feature, stage]) =>
        feature === 'daily_report' &&
        stage.startsWith('daily_report_data_tool_'),
    )
    .map(([, stage, outcome]) => [
      stage.replace('daily_report_data_tool_', ''),
      outcome,
    ]);
  expect(JSON.stringify(stages)).not.toContain('Lab note');
  expect(JSON.stringify(stages)).not.toContain('synthetic-call');
  if (mode === 'read') {
    expect(stages.slice(0, 12)).toEqual([
      ['provider', 'started'],
      ['fence', 'started'],
      ['fence', 'completed'],
      ['provider', 'completed'],
      ['callback_proof', 'started'],
      ['callback_proof', 'completed'],
      ['result', 'started'],
      ['result', 'completed'],
      ['provider', 'started'],
      ['fence', 'started'],
      ['fence', 'completed'],
      ['provider', 'completed'],
    ]);
  }
  if (mode === 'locked') {
    expect(stages.slice(-2)).toEqual([
      ['provider', 'authority_lost'],
      ['provider', 'failed'],
    ]);
    expect(
      stages.filter(
        ([stage, outcome]) => stage === 'fence' && outcome === 'completed',
      ),
    ).toHaveLength(1);
  }
  return finished;
}
