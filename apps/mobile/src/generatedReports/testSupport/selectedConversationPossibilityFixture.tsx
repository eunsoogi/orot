import { preparePossibilityDetail } from './possibilityDetailSetup';
import { createRecordRepository, type SqlDatabase } from '@orot/storage';
import { act, render, screen } from '@testing-library/react-native';
import type { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import type { ConversationArtifact } from '../../storage/conversationArtifactTypes';
import { openLocalAgentMemoryDatabase } from '../../storage/secureDatabase';
import { GeneratedReportDetailDestination } from '../GeneratedReportDetailDestination';
import { openGeneratedReportReader } from '../readers';

export async function expectSelectedRecordsPossibility(
  database: SqlDatabase,
  storage: ReturnType<typeof createConversationArtifactStorage>,
  saved: ConversationArtifact,
  syntheticSourceId: string,
  visibleBody: string,
) {
  const { legacy, probe, listeners } = await preparePossibilityDetail(
    database,
    storage,
    saved,
  );

  const reader = await openGeneratedReportReader();
  const catalog = await reader.list();
  const row = catalog.find(item => item.key === `conversation:${saved.id}`);
  const old = catalog.find(item => item.key === `conversation:${legacy.id}`);
  if (!row || !old) throw new Error('Selected catalog rows are missing.');
  expect(JSON.stringify(catalog)).not.toContain(visibleBody);

  const historical = await render(
    <GeneratedReportDetailDestination row={old} active />,
  );
  try {
    expect(await screen.findByText(visibleBody)).toBeTruthy();
    expect(probe).not.toHaveBeenCalled();
  } finally {
    await historical.unmount();
  }

  const opens = jest.mocked(openLocalAgentMemoryDatabase);
  const view = await render(
    <GeneratedReportDetailDestination row={row} active />,
  );
  try {
    // The first body comes from the real store read; no app-side probe gates it.
    expect(await screen.findByText(visibleBody)).toBeTruthy();
    expect(probe).not.toHaveBeenCalled();
    expect(
      screen.queryByTestId('generated-report-bookmark-original'),
    ).toBeNull();
    const settled = opens.mock.calls.length;
    await act(() => {
      for (const available of [false, true])
        for (const listener of [...listeners])
          listener({ kind: 'protectedData', available });
    });
    // A lock notification alone keeps the displayed body and reads nothing.
    expect(screen.getByText(visibleBody)).toBeTruthy();
    expect(opens.mock.calls.length).toBe(settled);
    expect(probe).not.toHaveBeenCalled();
  } finally {
    await view.unmount();
  }

  // #3142: deleting a row that only falls inside the cited period keeps the
  // saved original; the next read still shows it without a probe.
  expect(
    await createRecordRepository(database).delete(
      'health_observation',
      syntheticSourceId,
    ),
  ).toBe(true);
  const afterDelete = await render(
    <GeneratedReportDetailDestination row={row} active />,
  );
  try {
    expect(await screen.findByText(visibleBody)).toBeTruthy();
    expect(probe).not.toHaveBeenCalled();
  } finally {
    await afterDelete.unmount();
  }
}
