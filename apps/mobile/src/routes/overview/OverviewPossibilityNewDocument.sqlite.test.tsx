import { fireEvent, render, screen } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { watchMedicalDocumentQueries } from '../../medicalDocuments/testSupport/medicalDocumentQueryWatch';
import { createMedicalDocumentExamDateService } from '../../medicalDocuments/medicalDocumentExamDateService';
import {
  saveSyntheticDocument,
  syntheticCheckupDocument,
} from '../../medicalDocuments/testSupport/syntheticCheckupDocument';
import { healthContextFixture } from '../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';
import { answer } from '../../ragConversation/testSupport/structuredPossibilityReportFixture';
import { registerOverviewNativeSceneFixture } from './testSupport/overviewNativeSceneFixture';
import {
  installProtection,
  now,
  openFixture,
  stockSender,
} from './testSupport/overviewPossibilityFixture';

jest.mock('../../ragConversation/conversationExecutionNative');
registerOverviewNativeSceneFixture();

const notice = '새 문서를 반영하려면 다시 만들어 주세요';

test('an eligible document date write only adds a notice to the exact saved Possibility on return', async () => {
  const f = await healthContextFixture();
  const previous = AppState.currentState;
  AppState.currentState = 'active';
  installProtection();
  const { newStore, Screen, storage, database } = await openFixture(f);
  const store = newStore();
  const { send, generate } = stockSender(f);
  let restored: ReturnType<typeof newStore> | undefined;
  let mount: Awaited<ReturnType<typeof render>> | undefined;
  try {
    await store.attachExisting('selected', 0, now);
    mount = await render(<Screen store={store} send={send} />);
    await fireEvent.press(
      await screen.findByTestId('overview-create-possibility'),
    );
    expect(await screen.findByText(answer.observations)).toBeVisible();
    expect(screen.queryByText(notice)).toBeNull();
    const row = (await storage.list('selected')).items[0]!;
    const savedRaw = async () =>
      (
        await database.execute(
          'SELECT result_json FROM conversation_artifacts WHERE id=?',
          [row.id],
        )
      ).rows;
    const original = await savedRaw();
    const document = syntheticCheckupDocument();
    const records = await saveSyntheticDocument(database, document);
    await createMedicalDocumentExamDateService(async () => records)(
      document.id,
      '2026-10-02',
      'UTC',
    );
    expect(await savedRaw()).toEqual(original);

    await mount.unmount();
    mount = undefined;
    const watch = watchMedicalDocumentQueries(f.database);
    watch.fail = 'display';
    restored = newStore();
    await restored.attachExisting('selected', 0, now);
    mount = await render(<Screen store={restored} send={send} />);
    expect(await screen.findByText(answer.observations)).toBeVisible();
    expect(await screen.findByText(notice)).toBeVisible();
    expect(watch.count).toBe(0);
    expect(generate).toHaveBeenCalledTimes(1);
  } finally {
    await mount?.unmount();
    restored?.dispose();
    store.dispose();
    AppState.currentState = previous;
    f.close();
  }
});
