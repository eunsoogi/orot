import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { captureOverviewSummary } from '../../conversationTools/overviewSummaryReceipt';
import { fingerprint } from '../../aiFeatures/integration/evidenceUtils';
import { AppState } from 'react-native';
import { listRecentMaterial } from '../../generatedReports/catalog';
import { registerOverviewNativeSceneFixture } from './testSupport/overviewNativeSceneFixture';
import { Mounted, setup } from './testSupport/summaryRecovery';

jest.mock('../../ragConversation/conversationExecutionNative');
registerOverviewNativeSceneFixture();
const phase = AppState.currentState;
beforeEach(() => {
  AppState.currentState = 'active';
});
afterEach(() => {
  AppState.currentState = phase;
});
const analyze = async () => {
  const button = () => screen.getByRole('button', { name: '분석하기' });
  await waitFor(() => expect(button()).toBeEnabled());
  await fireEvent.press(button());
};

test('only the missing live presentation labels the previous body and retries the latest read', async () => {
  const { f, append, store, props } = await setup();
  const view = await render(<Mounted {...props} />);
  try {
    await analyze();
    const first = f.saved.analysis.hypotheses[0]!.summary;
    expect(await screen.findByText(first)).toBeVisible();
    const second = '두 번째 합성 요약입니다.';
    const run = f.synthesize.getMockImplementation()!;
    f.synthesize.mockImplementationOnce(async (...args) => {
      const r = await run(...args);
      if (r.status !== 'workflow' || r.result.status !== 'result')
        throw Error('Missing synthetic body');
      const value = r.result.value as typeof f.saved.analysis;
      return {
        ...r,
        result: {
          ...r.result,
          value: {
            ...value,
            hypotheses: value.hypotheses.map(h => ({ ...h, summary: second })),
          },
        },
      };
    });
    const storage = f.artifactStorage;
    const real = storage.readSessionPresentationMany.bind(storage);
    const reads = jest
      .spyOn(storage, 'readSessionPresentationMany')
      .mockImplementation(async (...args) => {
        const rows = await real(...args);
        return rows[0]?.status === 'complete' &&
          rows[0].healthSummary?.reference.summaryId ===
            append.mock.calls[1]?.[0].id
          ? []
          : rows;
      });
    await analyze();
    expect(await f.storage.list()).toHaveLength(2);
    expect(await listRecentMaterial(f.database)).toHaveLength(2);
    expect(screen.getByText(first)).toBeVisible();
    expect(screen.getByRole('alert')).toHaveTextContent(/이전 요약/);
    expect(screen.queryByText(second)).toBeNull();
    const receipt = () =>
      captureOverviewSummary(store, store.getSnapshot().activeId);
    expect(receipt()?.summaryId).toBe(append.mock.calls[0]![0].id);
    reads.mockRestore();
    await fireEvent.press(
      screen.getByRole('button', { name: '다시 불러오기' }),
    );
    expect(await screen.findByText(second)).toBeVisible();
    const summaryId = append.mock.calls[1]![0].id;
    expect(receipt()).toMatchObject({
      summaryId,
      revision: fingerprint(await f.storage.read(summaryId)),
    });
    expect(screen.queryByText(first)).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(f.synthesize).toHaveBeenCalledTimes(2);
    expect(append).toHaveBeenCalledTimes(2);
    expect(await listRecentMaterial(f.database)).toHaveLength(2);
  } finally {
    await view.unmount();
    store.dispose();
    f.close();
  }
});

test('a rejected send reports only this attempt and waits for explicit reanalysis', async () => {
  const { f, append, store, props, services, open } = await setup();
  const send = jest
    .fn(services.sendRagMessage)
    .mockRejectedValueOnce(Error('synthetic rejection'));
  const view = await render(
    <Mounted {...props} services={{ ...services, sendRagMessage: send }} />,
  );
  try {
    await screen.findByText('아직 만든 분석이 없어요.');
    const before = open.mock.calls.length;
    await analyze();
    const snapshot = store.getSnapshot();
    expect(
      snapshot.sessions.find(s => s.id === snapshot.activeId)?.error,
    ).toBeTruthy();
    expect(send).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenCalledTimes(before);
    expect(append).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent(/다시 분석/);
    expect(screen.queryByText('아직 만든 분석이 없어요.')).toBeNull();
    expect(screen.queryByText(/synthetic rejection/)).toBeNull();
    await analyze();
    expect(await screen.findByTestId('health-summary-card')).toBeVisible();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(send).toHaveBeenCalledTimes(2);
    expect(f.synthesize).toHaveBeenCalledTimes(1);
    expect(append).toHaveBeenCalledTimes(1);
    expect(await listRecentMaterial(f.database)).toHaveLength(1);
  } finally {
    await view.unmount();
    store.dispose();
    f.close();
  }
});

test('a send rejected after the action owner retires cannot publish feedback', async () => {
  const { store, props, services, f, append } = await setup();
  let admitted = true;
  const send = jest
    .fn(services.sendRagMessage)
    .mockImplementationOnce(async () => {
      admitted = false;
      throw Error('late synthetic rejection');
    });
  const view = await render(
    <Mounted
      {...props}
      actionsCurrent={() => admitted}
      services={{ ...services, sendRagMessage: send }}
    />,
  );
  try {
    await analyze();
    expect(send).toHaveBeenCalledTimes(1);
    await waitFor(() =>
      expect(
        store
          .getSnapshot()
          .sessions.find(row => row.id === store.getSnapshot().activeId)?.busy,
      ).toBe(false),
    );
    expect(screen.queryByRole('alert')).toBeNull();
    expect(append).not.toHaveBeenCalled();
  } finally {
    await view.unmount();
    store.dispose();
    f.close();
  }
});
