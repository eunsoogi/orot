import '../../../../test-support/mocks/safeArea';
import type { EvidenceReference } from '@orot/agent-runtime';
import { withReopenableDatabase } from '../../../../test-support/withMigratedDatabase';
import * as photos from '../../../ragConversation/conversationStoredPhotoNativeModule';
import { EvidenceSourceDetailScreen } from '../EvidenceSourceDetailScreen';
import { syntheticDirectJPEG } from '../testSupport/directPhotoSendFixture';
import {
  expectLockedPress,
  expectOpenSourceStays,
} from '../testSupport/expectLockedPress';
import { lockedPhone } from '../testSupport/lockedPhone';
import { startSourceReaders } from '../testSupport/lockedSourceReaders';
import {
  seedVisitSources,
  visitSourceKinds,
} from '../testSupport/lockedVisitSources';
import { syntheticFileModel } from '../testSupport/selectedFileTurnModels';
import { pairRows } from '../../../../test-support/pairRows';

jest.mock('../../../storage/secureDatabase', () => ({
  openLocalAgentMemoryDatabase: jest.fn(),
  openLocalStorage: jest.fn(),
  isCurrentLocalAgentMemoryDatabase: jest.fn(),
  isCurrentLocalRecordRepository: jest.fn(),
  readIsolatedOverview: {},
}));

// Each case opens the app over a real database twice.
jest.setTimeout(60_000);
const models = ['on-device', 'cloud without documents'] as const;
afterEach(() => jest.restoreAllMocks());

type App = ReturnType<typeof startSourceReaders>;
const cited = visitSourceKinds.map(
  kind => [`the ${kind} of a visit question`, app => app.cited(kind)] as const,
) satisfies (readonly [string, (app: App) => Promise<EvidenceReference>])[];
const sources: (readonly [string, (app: App) => Promise<EvidenceReference>])[] =
  [
    ...cited,
    [
      'a record inside research',
      async app => {
        const research = await app.cited('research');
        const read = await app.readSource(
          research,
          new AbortController().signal,
        );
        if (read.status !== 'available' || !('sources' in read.document))
          throw new Error('No research.');
        return read.document.sources.find(
          source => source.sourceKind === 'personal_record',
        )!;
      },
    ],
    ['a memory', app => app.memory()],
    ['a manual history entry', app => app.history()],
  ];

test.each(
  pairRows(sources, models).map(
    ([[name, find], kind]) => [name, kind, find] as const,
  ),
)('%s stays closed while the device is locked: %s', (name, kind, find) =>
  withReopenableDatabase(async ({ filename, disconnect }) => {
    disconnect();
    jest
      .spyOn(photos, 'optionalConversationStoredPhotoModule')
      .mockReturnValue({
        read: async () => [syntheticDirectJPEG],
        save: jest.fn(),
        reconcile: jest.fn(),
      });
    const model = syntheticFileModel(kind, {});
    await seedVisitSources(filename, {
      providerId: model.provider.id,
      modelId: model.modelId,
    });
    const phone = lockedPhone();
    const photo = name === 'the photo of a visit question';
    let app = startSourceReaders(filename);
    const source = (reference: EvidenceReference) => (
      <EvidenceSourceDetailScreen
        reference={reference}
        readSource={app.readSource}
        onBack={jest.fn()}
      />
    );
    try {
      await expectOpenSourceStays(phone, source(await find(app)), photo);
      await expectLockedPress(phone, source(await find(app)), photo);
      app.close();
      app = startSourceReaders(filename);
      const restarted = source(await find(app));
      await expectLockedPress(phone, restarted, photo);
      expect(model.requests).toHaveLength(0);
    } finally {
      app.close();
      phone.restore();
    }
  }),
);
