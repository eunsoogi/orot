import '../../../test-support/mocks/ownedRepositories';
import { createRecordRepository } from '@orot/storage';
import {
  isCurrentLocalAgentMemoryDatabase,
  isCurrentLocalRecordRepository,
  openLocalAgentMemoryDatabase,
  openLocalStorage,
} from '../../storage/secureDatabase';
import { conversationChangeUndoMs } from '../../storage/conversationChangeExpiry';
import {
  conversationChangeFixture,
  forget,
  save,
} from '../../storage/testSupport/conversationChangeFixture';
import { loadUnifiedLocalMemories } from '../unifiedSavedMemories';

jest.mock('../unifiedSavedMemories', () =>
  require('../../../test-support/loadLocalEntryPoint').loadLocalEntryPoint(
    'src/memory/unifiedSavedMemories',
  ),
);
jest.mock('../openSavedGeneratedReportReferences', () =>
  require('../../../test-support/loadLocalEntryPoint').loadLocalEntryPoint(
    'src/memory/openSavedGeneratedReportReferences',
  ),
);

afterEach(() => jest.restoreAllMocks());

test('opening the memory library removes an earlier text after its seven days', async () => {
  const f = await conversationChangeFixture();
  jest.mocked(openLocalAgentMemoryDatabase).mockResolvedValue(f.database);
  jest.mocked(isCurrentLocalAgentMemoryDatabase).mockReturnValue(true);
  jest
    .mocked(openLocalStorage)
    .mockResolvedValue(createRecordRepository(f.database));
  jest.mocked(isCurrentLocalRecordRepository).mockReturnValue(true);
  try {
    await f.say('저는 메트포르민을 먹어요.', [
      save('메트포르민을 먹어요.', '메트포르민을 먹어요'),
    ]);
    const { requestId } = await f.say('메트포르민 얘기는 잊어줘.', [
      forget('메트포르민'),
    ]);
    const kept = async () =>
      (
        await f.database.execute(
          'SELECT copy_json FROM conversation_changes WHERE copy_json IS NOT NULL',
        )
      ).rows.length;
    const open = () => loadUnifiedLocalMemories(undefined, true);
    expect(JSON.stringify(await open())).not.toContain('메트포르민');
    expect(await kept()).toBe(1);

    const over = Date.now() + conversationChangeUndoMs + 1;
    jest.spyOn(Date, 'now').mockReturnValue(over);
    // Before the removal the copy is already closed to everyone.
    expect(await kept()).toBe(1);
    const [line] = await f.lines(requestId);
    expect(line).toMatchObject({ state: 'done', undoable: false });
    expect(line.removedText).toBeUndefined();
    expect(JSON.stringify(await open())).not.toContain('메트포르민');
    expect(await kept()).toBe(0);
  } finally {
    f.close();
  }
});
