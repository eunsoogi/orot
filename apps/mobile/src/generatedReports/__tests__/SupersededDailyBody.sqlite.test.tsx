import '../testSupport/mockReportReader';
import '../../../test-support/mocks/conversationExecution';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import { useState } from 'react';
import { AppState } from 'react-native';
import { withReopenableDatabase } from '../../../test-support/withMigratedDatabase';
import { createDailyReportService } from '../../aiFeatures/integration/dailyReportService';
import { dailyReportPresentation } from '../../aiFeatures/integration/conversationDailyReportText';
import {
  prepareReportDatabase,
  reportProvider,
  reportRequest,
  selectedReportProvider,
} from '../../aiFeatures/integration/testSupport/dailyReportFailureStageFixtures';
import { NavigationMotionContext } from '../../navigation/NavigationMotionContext';
import { listRecentMaterial, readProtectedOrdinaryCatalog } from '../catalog';
import { carryCatalogRowOwner } from '../catalogRowOwner';
import { GeneratedReportBrowser } from '../GeneratedReportBrowser';
import { GeneratedReportDetailDestination } from '../GeneratedReportDetailDestination';
import {
  createGeneratedReportReader,
  openGeneratedReportReader,
} from '../readers';
import { holdMockHealthSummaryProtection } from '../testSupport/standaloneHealthSummaryFixture';
import type { GeneratedReportRow } from '../types';
import { dailyTestConsent } from '../../aiFeatures/integration/testSupport/dailyTestConsent';

test('the owned full Records route cold-opens the exact committed Daily predecessor, not the current head', () =>
  withReopenableDatabase(async connection => {
    holdMockHealthSummaryProtection();
    const database = connection.database;
    await prepareReportDatabase(database);
    const priorId = 'fixture-daily-predecessor';
    const nextId = 'fixture-daily-successor';
    const provider = reportProvider();
    const generate = jest.spyOn(provider, 'generate');
    const authorize = jest.fn(async () => 'authorized' as const);
    const service = (runId: string, now: string) =>
      createDailyReportService({
        database,
        createRunId: () => runId,
        now: () => now,
        resolveSelected: async () => selectedReportProvider(provider, true),
        consent: dailyTestConsent(authorize),
      });
    const first = await service(
      priorId,
      '2035-01-01T12:00:00Z',
    )(reportRequest());
    const next = await service(
      nextId,
      '2035-01-01T12:01:00Z',
    )({
      ...reportRequest(),
      mode: { kind: 'revise', expectedRunId: priorId },
    });
    expect(first.status).toBe('completed');
    expect(next.status).toBe('completed');
    if (first.status !== 'completed' || next.status !== 'completed')
      throw Error('The two real service commits are required.');
    expect(first.report.generatedAt).not.toBe(next.report.generatedAt);
    expect(generate).toHaveBeenCalledTimes(2);
    connection.reopen();
    const reopened = connection.database;
    expect(reopened).not.toBe(database);
    const unavailableData = jest.fn(async () => {
      throw Error('Display cannot acquire source/model ports.');
    });
    const reader = createGeneratedReportReader(
      reopened,
      { data: unavailableData, records: unavailableData },
      current => current === reopened,
    );
    jest.mocked(openGeneratedReportReader).mockResolvedValue(reader);
    const prior = (await reader.list()).find(row => row.id === priorId);
    expect(prior?.unavailable).toBe(false);
    expect(
      (await listRecentMaterial(reopened)).map(row => row.id),
    ).not.toContain(priorId);
    expect(
      (await readProtectedOrdinaryCatalog(reopened)).map(row => row.id),
    ).not.toContain(priorId);
    // A raw read did not pass the catalog's native-owned exact retained tap.
    if (!prior) throw Error('Expected the previous full Records row.');
    expect(
      await reader.read(
        prior,
        new AbortController().signal,
        undefined,
        undefined,
        true,
      ),
    ).toBeNull();
    const activity = AppState.currentState;
    AppState.currentState = 'active';
    const ownership = { isCurrent: () => true, subscribe: () => () => {} };
    const opened = jest.fn();
    function Journey() {
      const [row, pick] = useState<GeneratedReportRow>();
      return row ? (
        <GeneratedReportDetailDestination row={row} active />
      ) : (
        <GeneratedReportBrowser
          destination
          ownership={ownership}
          open={async () => reader}
          onOpenDestination={listedRow => {
            const selected = carryCatalogRowOwner(listedRow, { ...listedRow });
            opened(selected);
            pick(selected);
          }}
        />
      );
    }
    const ui = await render(
      <NavigationMotionContext.Provider value>
        <Journey />
      </NavigationMotionContext.Provider>,
    );
    try {
      await fireEvent.press(
        await ui.findByTestId('generated-report-' + prior.key),
      );
      await waitFor(() =>
        expect(opened).toHaveBeenCalledWith(
          expect.objectContaining({
            id: priorId,
            createdAt: first.report.generatedAt,
          }),
        ),
      );
      const admitted = opened.mock.calls[0]![0] as GeneratedReportRow;
      const body = await reader.read(
        admitted,
        new AbortController().signal,
        undefined,
        undefined,
        true,
      );
      expect(body?.dailyReport).toBeDefined();
      const projected = dailyReportPresentation({
        status: 'saved',
        context: first.context,
        report: first.report,
        runId: priorId,
        revision: 1,
        lineage: [],
      });
      expect(body?.dailyReport).toEqual(projected);
      const introduction = projected.introduction;
      if (!introduction) throw Error('Expected saved Daily cutoff text.');
      expect(await ui.findByText(introduction)).toBeVisible();
      expect(unavailableData).not.toHaveBeenCalled();
      expect(generate).toHaveBeenCalledTimes(2);
      expect(authorize).toHaveBeenCalledTimes(2);
    } finally {
      await ui.unmount();
      AppState.currentState = activity;
      generate.mockRestore();
    }
  }));
