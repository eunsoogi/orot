import { sourcesOpen } from '../testSupport/sourcesOpen';
import { registerReportCalendarCitation } from '../dailyReportCalendarCitation';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { fingerprint } from '../evidenceUtils';
import type { DailyReportLookup } from '../../../storage/dailyReportStorageTypes';

test.each(['validate', 'readSource'] as const)(
  'calendar citation %s rejects a lookup that resolves after cancellation',
  async method => {
    // Only the citation envelope is needed: no personal data or native query is used.
    const saved = {
      status: 'saved',
      runId: 'synthetic-report',
      revision: 1,
      context: {
        interval: { fromInclusive: '2035-01-01T00:00:00Z' },
        provider: { providerId: 'fake', modelId: 'fake' },
      },
      report: {
        observations: [],
        supportedContext: [],
        generatedAt: '2035-01-01T12:00:00Z',
      },
      lineage: [],
    } as unknown as Extract<DailyReportLookup, { status: 'saved' }>;
    const revision = fingerprint({
      runId: saved.runId,
      revision: saved.revision,
      context: saved.context,
      report: saved.report,
      lineage: saved.lineage,
    });
    const registry = new LocalEvidenceReferenceRegistry();
    const add = jest.spyOn(registry, 'add');
    let finish!: (value: DailyReportLookup) => void;
    const lookup = jest.fn(
      (_signal?: AbortSignal) =>
        new Promise<DailyReportLookup>(resolve => {
          finish = resolve;
        }),
    );
    registerReportCalendarCitation(saved, revision, registry, lookup, lookup);
    const entry = add.mock.calls[0]![0];
    const controller = new AbortController();
    const pending =
      method === 'validate'
        ? entry.validate(controller.signal)
        : entry.readSource(controller.signal);
    expect(lookup).toHaveBeenCalledWith(controller.signal);
    controller.abort();
    finish(saved);
    expect(await pending).toEqual(
      method === 'validate' ? false : { status: 'unavailable' },
    );
  },
);

test('a Calendar source click uses the saved proof, and subsequent model evidence still uses the live proof', async () => {
  const saved = {
    status: 'saved' as const,
    runId: 'synthetic-saved',
    revision: 1,
    context: {
      interval: { fromInclusive: '2035-01-01T00:00:00Z' },
      provider: { providerId: 'synthetic', modelId: 'synthetic' },
    },
    report: {
      observations: [
        {
          text: 'Saved synthetic plan',
          sourceReferences: [{ source: 'system_calendar' }],
        },
      ],
      supportedContext: [],
      generatedAt: '2035-01-01T12:00:00Z',
    },
    lineage: [],
  } as unknown as Extract<DailyReportLookup, { status: 'saved' }>;
  const { runId, revision, context, report, lineage } = saved;
  const registry = new LocalEvidenceReferenceRegistry();
  const strict = jest.fn(async () => ({ status: 'error' as const }));
  const display = jest.fn(async (): Promise<DailyReportLookup> => saved);
  const citation = registerReportCalendarCitation(
    saved,
    fingerprint({ runId, revision, context, report, lineage }),
    registry,
    strict,
    display,
  );
  const signal = new AbortController().signal;
  expect(
    await registry.readSource(citation, signal, 'saved-source'),
  ).toMatchObject({
    status: 'available',
    document: {
      analysis: { hypotheses: [{ summary: 'Saved synthetic plan' }] },
    },
  });
  expect(display).toHaveBeenCalledTimes(2);
  expect(strict).not.toHaveBeenCalled();
  expect(await sourcesOpen(registry, [citation], signal)).toBe(false);
  expect(strict).toHaveBeenCalledTimes(1);
  // Capture and model calls with no period reader must still fail closed on lookup error.
  expect(await registry.readSource(citation, signal)).toEqual({
    status: 'unavailable',
  });
  expect(strict).toHaveBeenCalledTimes(2);
  display.mockResolvedValueOnce({ status: 'error' });
  expect(await registry.readSource(citation, signal, 'saved-source')).toEqual({
    status: 'unavailable',
  });
  display.mockResolvedValue({ ...saved, revision: 2 });
  expect(await registry.readSource(citation, signal, 'saved-source')).toEqual({
    status: 'changed',
  });
  expect(strict).toHaveBeenCalledTimes(2);
});
