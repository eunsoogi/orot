import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { healthContextFixture } from '../../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';
import { t } from '../../../i18n';
import { createConversationSessions } from '../../../ragConversation/conversationSessions';
import { answer as structuredAnswer } from '../../../ragConversation/testSupport/structuredPossibilityReportFixture';
import {
  installProtection,
  now,
  openFixture,
  stockSender,
} from './overviewPossibilityFixture';
import {
  MountedPossibilitySurface,
  type PossibilitySurfaceSend,
} from './possibilityErrorSurfaceFixture';

const newAnalysisFailed = t(
  'ragConversation.possibilityNewRequestFailedNotice',
);
type Api = Awaited<ReturnType<typeof openFixture>>;
type StoreOptions = NonNullable<
  Parameters<typeof createConversationSessions>[0]
>;

/** One report is already on screen, unless a test needs none; the next event decides what is announced. */
export async function withShownReport(
  work: (c: {
    api: Api;
    f: Awaited<ReturnType<typeof healthContextFixture>>;
    store: ReturnType<typeof createConversationSessions>;
    id: number;
    create: () => Promise<void>;
    row: () => ReturnType<
      ReturnType<typeof createConversationSessions>['getSnapshot']
    >['sessions'][number];
    sendNext: (send: PossibilitySurfaceSend) => void;
    stock: PossibilitySurfaceSend;
  }) => Promise<void>,
  {
    withoutReport,
    ...options
  }: Partial<StoreOptions> & { withoutReport?: true } = {},
) {
  installProtection(true);
  const f = await healthContextFixture();
  const api = await openFixture(f);
  const { send: stock } = stockSender(f);
  let next: PossibilitySurfaceSend = stock;
  const send: PossibilitySurfaceSend = (...args) => next(...args);
  const store = createConversationSessions({
    ...api.sessionOptions(false),
    ...options,
  });
  const id = (await store.attachExisting('selected', 0, now))!;
  const row = () => store.getSnapshot().sessions.find(s => s.id === id)!;
  const view = await render(
    <MountedPossibilitySurface
      store={store}
      send={send}
      openDatabase={api.openDatabase}
      database={api.database}
      ownership={{ isCurrent: () => true, subscribe: () => () => {} }}
    />,
  );
  const create = async () => {
    await fireEvent.press(
      await screen.findByTestId('overview-create-possibility'),
    );
    await waitFor(() => expect(row().busy).toBe(false));
  };
  try {
    if (withoutReport) await screen.findByTestId('overview-create-possibility');
    else {
      await create();
      expect(
        await screen.findByText(structuredAnswer.observations),
      ).toBeVisible();
    }
    await work({
      api,
      f,
      store,
      id,
      create,
      row,
      stock,
      sendNext: value => {
        next = value;
      },
    });
    expect(screen.queryByText(newAnalysisFailed)).toBeNull();
  } finally {
    await view.unmount();
    jest.restoreAllMocks();
    store.dispose();
    f.close();
  }
}

/** Exactly one announcement, in the report card or in the floating reply. */
export function expectOneError(place: 'card' | 'floating', text: string) {
  expect(screen.getAllByTestId('rag-conversation-error')).toHaveLength(1);
  expect(screen.getByTestId('rag-conversation-error')).toHaveTextContent(text);
  expect(
    Boolean(screen.queryByTestId('overview-possibility-inline-error')),
  ).toBe(place === 'card');
  expect(Boolean(screen.queryByTestId('overview-floating-error-dismiss'))).toBe(
    place === 'floating',
  );
}
