import '../../../test-support/mocks/safeArea';
import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { Alert, AppState } from 'react-native';
import { bindCatalogRowOwner } from '../../generatedReports/catalogRowOwner';
import { openGeneratedReportReader } from '../../generatedReports/readers';
import { generatedReportCopy as copy } from '../../generatedReports/text';
import type { GeneratedReportRow } from '../../generatedReports/types';
import { createNavigationGeometrySnapshot } from '../../navigation/navigationGeometry';
import { openGeometry } from '../../navigation/testSupport/navigationOpenGeometry';
import { notifyLocalSourceDeleted } from '../../storage/localDataClearEvents';
import { installReportAppState } from '../testSupport/generatedReportPublicSourceFixture';
import { renderRecordsRouteTest } from '../testSupport/renderRecordsRouteTest';

let mockGeometry: ReturnType<typeof createNavigationGeometrySnapshot>;
jest.mock('../../navigation/NavigationGeometryProvider', () => ({
  ...jest.requireActual('../../navigation/NavigationGeometryProvider'),
  useNavigationGeometry: () => mockGeometry,
}));
jest.mock('../../generatedReports/readers', () => ({
  openGeneratedReportReader: jest.fn(),
}));

function report(kind: 'daily_report' | 'visit_questions'): GeneratedReportRow {
  const origin = kind === 'daily_report' ? 'summary' : 'visit';
  return {
    key: `${origin}:selected`,
    id: 'selected',
    kind,
    origin,
    unavailable: false,
    createdAt: '2035-01-01T00:00:00Z',
    removalVersion: 'synthetic-selected-revision',
  };
}

const deleteID = 'generated-material-detail-delete';
const body = 'Synthetic protected saved body';

async function open(row: GeneratedReportRow) {
  const controller = await renderRecordsRouteTest();
  await fireEvent.press(screen.getByTestId('records-open-generated-reports'));
  await fireEvent.press(
    await screen.findByTestId(`generated-report-${row.key}`),
  );
  await waitFor(() => expect(screen.getByText(body)).toBeVisible());
  return controller;
}

beforeEach(() => {
  AppState.currentState = 'active';
  jest.clearAllMocks();
});

afterEach(() => jest.restoreAllMocks());

test.each([
  ['daily_report', true],
  ['visit_questions', false],
] as const)(
  'shared %s detail action confirms exact revision and closes only its detail (Duo=%s)',
  async (kind, duo) => {
    mockGeometry = createNavigationGeometrySnapshot({
      ...openGeometry,
      reservedRegions: duo ? openGeometry.reservedRegions : [],
    });
    const row = report(kind);
    const sibling = { ...row, id: 'other', key: `${row.origin}:other` };
    bindCatalogRowOwner(row, () => true);
    let deleted = false;
    const commit = jest.fn(async () => {
      deleted = true;
      // Ordinary committed invalidation can retire the detail body before Back.
      notifyLocalSourceDeleted();
      return true;
    });
    const prepare = jest.fn(async () => commit);
    jest.mocked(openGeneratedReportReader).mockResolvedValue({
      catalogOwnerCurrent: () => true,
      list: async () => (deleted ? [sibling] : [row, sibling]),
      read: async selected =>
        deleted && selected.id === row.id ? null : { paragraphs: [body] },
      prepareCatalogRemoval: prepare,
      readBookmarkedDiseasePossibilities: async () => null,
    });
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const controller = await open(row);
    const action = await screen.findByTestId(deleteID);
    expect(action).toBeEnabled();
    const controls = screen.getByTestId(
      duo ? 'navigation-right-rail' : 'navigation-bottom-single-row',
    );
    expect(within(controls).getByTestId('navigation-back')).toBeEnabled();
    expect(
      within(screen.getByTestId('navigation-page-action-surface')).getByTestId(
        deleteID,
      ),
    ).toBe(action);
    await fireEvent.press(action);
    await waitFor(() => expect(alert).toHaveBeenCalled());
    expect(prepare).toHaveBeenCalledWith(
      row,
      expect.any(AbortSignal),
      expect.any(Function),
    );
    expect(commit).not.toHaveBeenCalled();
    await act(async () => alert.mock.calls.at(-1)?.[2]?.[1]?.onPress?.());
    await waitFor(() =>
      expect(controller.getSnapshot().currentRoute.name).toBe(
        'generated-reports',
      ),
    );
    expect(commit).toHaveBeenCalledTimes(1);
    expect(
      await screen.findByTestId(`generated-report-${sibling.key}`),
    ).toBeVisible();
    expect(screen.queryByTestId(`generated-report-${row.key}`)).toBeNull();
  },
);

test('cancel and failed confirmation keep the exact detail; a retired owner cannot confirm again', async () => {
  mockGeometry = null;
  const row = report('daily_report');
  let owner = true;
  bindCatalogRowOwner(row, () => owner);
  const commit = jest.fn(async () => false);
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  jest.mocked(openGeneratedReportReader).mockResolvedValue({
    catalogOwnerCurrent: () => owner,
    list: async () => [row],
    read: async () => ({ paragraphs: [body] }),
    prepareCatalogRemoval: async () => commit,
    readBookmarkedDiseasePossibilities: async () => null,
  });
  const controller = await open(row);
  async function prompt() {
    await fireEvent.press(await screen.findByTestId(deleteID));
    return alert.mock.calls.at(-1)?.[2];
  }
  const cancelled = await prompt();
  await act(() => cancelled?.[0]?.onPress?.());
  await act(() => cancelled?.[1]?.onPress?.());
  expect(commit).not.toHaveBeenCalled();
  const failed = await prompt();
  await act(async () => failed?.[1]?.onPress?.());
  expect(commit).toHaveBeenCalledTimes(1);
  expect(alert.mock.calls.at(-1)?.[0]).toBe(copy.catalogRemoveFailed);
  expect(screen.getByText(body)).toBeVisible();
  const replaced = await prompt();
  await act(() => notifyLocalSourceDeleted());
  await act(() => replaced?.[1]?.onPress?.());
  expect(commit).toHaveBeenCalledTimes(1);
  const stale = await prompt();
  owner = false;
  await act(() => stale?.[1]?.onPress?.());
  expect(commit).toHaveBeenCalledTimes(1);
  expect(controller.getSnapshot().currentRoute.name).toBe(
    'generated-report-detail',
  );
});

test.each([
  ['without a positive catalog owner', false, {}],
  ['without an exact deletion revision', true, { removalVersion: undefined }],
  ['listed as unavailable', true, { unavailable: true }],
])(
  'the detail of a row %s has no action',
  async (_name, owner, change: Partial<GeneratedReportRow>) => {
    mockGeometry = null;
    const row = { ...report('daily_report'), ...change };
    if (owner) bindCatalogRowOwner(row, () => true);
    const prepare = jest.fn();
    jest.mocked(openGeneratedReportReader).mockResolvedValue({
      catalogOwnerCurrent: () => true,
      list: async () => [row],
      read: async () => ({ paragraphs: [body] }),
      prepareCatalogRemoval: prepare,
      readBookmarkedDiseasePossibilities: async () => null,
    });
    await open(row);
    expect(screen.queryByTestId(deleteID)).toBeNull();
    expect(prepare).not.toHaveBeenCalled();
  },
);

test('leaving a suspended detail retires its body, citation and pending deletion together', async () => {
  mockGeometry = null;
  const phase = installReportAppState();
  const row = report('daily_report');
  bindCatalogRowOwner(row, () => true);
  const commit = jest.fn(async () => true);
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  const read = jest.fn().mockResolvedValue({
    paragraphs: [body],
    conversationSources: {
      target: {
        sessionId: 'session',
        sessionVersion: 0,
        turnId: row.id,
        createdAt: row.createdAt,
      },
      citations: [{ ordinal: 0, kind: 'personal_record' }],
    },
  });
  jest.mocked(openGeneratedReportReader).mockResolvedValue({
    catalogOwnerCurrent: () => true,
    list: async () => [row],
    read,
    prepareCatalogRemoval: async () => commit,
    readBookmarkedDiseasePossibilities: async () => null,
  });
  const controller = await open(row);
  const citation = 'generated-report-source-citation-0';
  const remove = screen.getByTestId(deleteID);
  for (const next of ['inactive', 'background', 'active'] as const) {
    await phase(next);
    expect(screen.getByTestId(deleteID)).toBeEnabled();
    expect(screen.getByTestId(citation)).toBeEnabled();
    expect(screen.getByText(body)).toBeVisible();
    expect(read).toHaveBeenCalledTimes(1);
    if (next !== 'active') await fireEvent.press(screen.getByTestId(deleteID));
    expect(alert).not.toHaveBeenCalled();
  }
  expect(screen.getByTestId(deleteID)).toBe(remove);
  await fireEvent.press(remove);
  await waitFor(() => expect(alert).toHaveBeenCalledTimes(1));
  const confirm = alert.mock.calls[0]?.[2]?.[1]?.onPress;
  expect(confirm).toEqual(expect.any(Function));
  await phase('background');
  await act(async () => {
    expect(await controller.requestBack()).toBe(true);
  });
  await phase('active');
  await act(async () => confirm?.());
  expect(controller.getSnapshot().currentRoute.name).toBe('generated-reports');
  expect(screen.queryByText(body)).toBeNull();
  expect(screen.queryByTestId(citation)).toBeNull();
  expect(screen.queryByTestId(deleteID)).toBeNull();
  expect(commit).not.toHaveBeenCalled();
  expect(read).toHaveBeenCalledTimes(1);
});
