import '../testSupport/mockReportReader';
import '../../../test-support/mocks/safeArea';
import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { createRecordRepository } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { withReopenableDatabase } from '../../../test-support/withMigratedDatabase';
import { EvidenceSourceDetailScreen } from '../../aiFeatures/integration/EvidenceSourceDetailScreen';
import {
  expectLockedPress,
  expectOpenSourceStays,
} from '../../aiFeatures/integration/testSupport/expectLockedPress';
import { healthContextFixture } from '../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';
import { lockedPhone } from '../../aiFeatures/integration/testSupport/lockedPhone';
import { ensureHealthContextGeneration } from '../../healthEvidence/healthContext/generation';
import { createLocalHealthEvidenceRepository } from '../../healthEvidence/localEvidenceRepository';
import { t } from '../../i18n';
import { currentCanonicalEvidenceOwner } from '../../storage/canonicalEvidenceOwner';
import { guardedNativeDatabase } from '../../storage/protectedReadEpoch';
import { isCurrentLocalRecordRepository } from '../../storage/secureDatabase';
import { GeneratedReportDetailDestination } from '../GeneratedReportDetailDestination';
import { GeneratedReportSourceDestination } from '../GeneratedReportSourceDestination';
import {
  createGeneratedReportReader,
  openGeneratedReportReader,
} from '../readers';
import { seedEditedVisitRecordsSource } from '../testSupport/editedVisitRecordsSourceFixture';
import { seedSavedVisitRecordsPeriod } from '../testSupport/savedVisitRecordsPeriodFixture';
import type { GeneratedReportCitationSelection } from '../types';

jest.mock('../../storage/canonicalEvidenceOwner');
jest.mock('../../storage/secureDatabase', () =>
  require('../../../test-support/secureDatabaseMock').secureDatabaseMock(
    'isCurrentLocalRecordRepository',
  ),
);
jest.setTimeout(30_000);
afterEach(() => jest.mocked(currentCanonicalEvidenceOwner).mockReset());

type Kind = 'summary' | 'visit span' | 'visit meal' | 'visit period';
const visits = ['visit span', 'visit meal', 'visit period'] as const;

async function seed(kind: Kind, file: string, model: string) {
  if (kind === 'summary') {
    const f = await healthContextFixture(undefined, file);
    await f.storage.append({ ...f.saved, providerId: model, modelId: model });
    return f.close();
  }
  const { database, close } = openSqliteTestDatabase(file);
  await ensureHealthContextGeneration(database);
  const records = createRecordRepository(database);
  if (kind === 'visit period')
    await seedSavedVisitRecordsPeriod(database, records, 'settled');
  else
    await seedEditedVisitRecordsSource(
      database,
      records,
      kind === 'visit span' ? 'span' : 'meal',
    );
  close();
}

/** Records over the file, as after a restart. */
function startRecords(file: string) {
  const raw = openSqliteTestDatabase(file);
  const database = guardedNativeDatabase(raw.database);
  const records = createRecordRepository(database);
  jest.mocked(currentCanonicalEvidenceOwner).mockReturnValue(database);
  jest
    .mocked(isCurrentLocalRecordRepository)
    .mockImplementation(candidate => candidate === records);
  const repository = createLocalHealthEvidenceRepository(database);
  const reader = createGeneratedReportReader(
    database,
    {
      data: async () =>
        ({ repository, isCurrentDatabase: () => true }) as never,
      records: async () => records,
    },
    candidate => candidate === database,
  );
  jest.mocked(openGeneratedReportReader).mockResolvedValue(reader);
  return {
    reader,
    close: raw.close,
    /** The screen that a press on the source in the saved report opens. */
    async source() {
      const row = (await reader.list()).find(
        ({ kind, origin }) =>
          origin === 'summary' || kind === 'visit_questions',
      )!;
      const taps = jest.fn((_: GeneratedReportCitationSelection) => true);
      const report = await render(
        <GeneratedReportDetailDestination
          active
          row={row}
          openReportSource={taps}
        />,
      );
      await fireEvent.press(
        await screen.findByTestId(
          /^(?:generated-report-source-citation-0|next-visit-source-0-0)$/u,
        ),
      );
      await report.unmount();
      return (
        <GeneratedReportSourceDestination
          active
          selection={taps.mock.calls[0]![0]}
          routeKey="locked-source"
          onBack={jest.fn()}
        />
      );
    },
  };
}

const withRecords = (
  kind: Kind,
  model: string,
  run: (f: {
    phone: ReturnType<typeof lockedPhone>;
    start: () => ReturnType<typeof startRecords>;
  }) => Promise<void>,
) =>
  withReopenableDatabase(async ({ filename, disconnect }) => {
    disconnect();
    await seed(kind, filename, model);
    const phone = lockedPhone();
    let app: ReturnType<typeof startRecords> | undefined;
    try {
      await run({
        phone,
        start() {
          app?.close();
          return (app = startRecords(filename));
        },
      });
    } finally {
      app?.close();
      phone.restore();
    }
  });
const opened = () => screen.queryByTestId('ai-feature-source-content');

test.each(['on-device', 'cloud'])(
  'the source of a Health Summary stays closed while locked: %s',
  model =>
    withRecords('summary', model, async ({ phone, start }) => {
      const source = await start().source();
      await expectOpenSourceStays(phone, source);
      await expectLockedPress(phone, source);
      await expectLockedPress(phone, await start().source());
    }),
);

test.each(visits)('a %s waits for the unlock and opens by itself', kind =>
  withRecords(kind, 'on-device', async ({ phone, start }) => {
    const source = await start().source();
    await expectOpenSourceStays(phone, source);
    for (const refusing of [false, true]) {
      phone.refusing = refusing;
      await phone.lock();
      phone.reads = 0;
      const view = await render(source);
      await waitFor(() =>
        expect(screen.getByText(t('aiFeatures.source.loading'))).toBeVisible(),
      );
      expect(phone.reads).toBe(0);
      await phone.unlock();
      await waitFor(() => expect(opened()).toBeTruthy());
      await view.unmount();
    }
    await expectOpenSourceStays(phone, await start().source());
  }),
);

test.each(visits)(
  'a %s that was found before the lock is not read during it',
  kind =>
    withRecords(kind, 'on-device', async ({ phone, start }) => {
      const app = start();
      const source = await app.source();
      const { target } = source.props.selection;
      if (!('visitQuestion' in target)) throw new Error('No visit question.');
      const { signal } = new AbortController();
      const found = await app.reader.savedVisitSource!(
        target,
        signal,
        () => true,
      );
      await expectLockedPress(
        phone,
        <EvidenceSourceDetailScreen
          reference={found!.reference}
          readSource={(_reference, reading) => found!.read(reading)}
          onBack={jest.fn()}
        />,
      );
    }),
);

test.each(visits)('a lock during the read of a %s only delays it', kind =>
  withRecords(kind, 'on-device', async ({ phone, start }) => {
    const app = start();
    const find = app.reader.savedVisitSource!;
    const locked = jest.fn(phone.lock);
    jest
      .spyOn(app.reader, 'savedVisitSource')
      .mockImplementation(async (...request) => {
        const found = await find(...request);
        if (!found) return;
        const read: typeof found.read = async signal => {
          if (!locked.mock.calls.length) {
            await locked();
            phone.reads = 0;
          }
          return found.read(signal);
        };
        return { ...found, read };
      });
    const view = await render(await app.source());
    await waitFor(() => expect(locked).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(phone.reads).toBe(0));
    expect(opened()).toBeNull();
    await phone.unlock();
    await waitFor(() => expect(opened()).toBeTruthy());
    await view.unmount();
  }),
);
