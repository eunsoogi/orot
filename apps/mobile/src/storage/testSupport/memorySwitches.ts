import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { setupMemoryEnrollments } from '../ordinaryConversationMemoryEnrollment';

/** The save switches over a synthetic database and Keychain. A test file that
 * uses it mocks both native owners first. */
type Owners = typeof import('../ordinaryConversationMemoryDeviceOwner');
type Owner = Owners['authoredRoutineMemoryDeviceOwner'];
type Row = { enabled: number; generation: number; device_epoch: string | null };
type Status = 'active' | 'suspended' | 'revoked';
const live = () => true;
export const epoch = 'a'.repeat(64);
export const otherEpoch = 'b'.repeat(64);
export const on: Row = { enabled: 1, generation: 1, device_epoch: epoch };
export const off: Row = { enabled: 0, generation: 2, device_epoch: null };

const switches = {
  'authored-routine': 'authoredRoutineMemoryDeviceOwner',
  'authored-note': 'authoredNoteMemoryDeviceOwner',
  'reply-preferences': undefined,
} as const;
type Scope = keyof typeof switches;
const stored = {
  'authored-routine': ['authored_routine_memory', 'authored-routine-memory'],
  'authored-note': ['authored_note_memory', 'authored-note-memory'],
  'reply-preferences': [
    'ordinary_conversation_memory',
    'ordinary-conversation-memory',
  ],
} as const;

export let keychain: Map<string, { username: string; password: string }>;
/** Runs before every permission write, so a test can act at that moment. */
let beforeWrite: (status: Status) => void | Promise<void>;
export const onPermissionWrite = (act: typeof beforeWrite) => {
  beforeWrite = act;
};
let databases: ReturnType<typeof openSqliteTestDatabase>[];
beforeEach(() => {
  keychain = new Map();
  beforeWrite = () => {};
  databases = [];
});
afterEach(() => databases.forEach(database => database.close()));

/** A started app: only the database and the Keychain outlive a restart. */
export function start(scope: Scope, database: unknown): Owner {
  let owner!: Owner;
  jest.isolateModules(() => {
    const native = require('react-native-keychain') as jest.Mocked<
      typeof import('react-native-keychain')
    >;
    native.getGenericPassword.mockImplementation(
      async options => (keychain.get(options!.service!) ?? false) as never,
    );
    native.setGenericPassword.mockImplementation(
      async (username, password, options) => {
        await beforeWrite(JSON.parse(password).status);
        keychain.set(options!.service!, { username, password });
        return {} as never;
      },
    );
    require('../secureDatabase').openLocalAgentMemoryDatabase.mockResolvedValue(
      database,
    );
    const owners =
      require('../ordinaryConversationMemoryDeviceOwner') as Owners;
    const name = switches[scope];
    owner = name
      ? (owners[name] as Owner)
      : ({
          openOwner: owners.openOrdinaryConversationMemoryOwner,
          captureAdmission: owners.captureOrdinaryConversationMemoryAdmission,
          readSettings: owners.readOrdinaryConversationMemorySettings,
        } as unknown as Owner);
  });
  return owner;
}

export async function state(
  row?: Row,
  key?: { status: Status; generation?: string },
  scope: Scope = 'authored-routine',
) {
  const sqlite = openSqliteTestDatabase(':memory:');
  databases.push(sqlite);
  await setupMemoryEnrollments(sqlite.database);
  const [table, identity] = stored[scope];
  if (row)
    await sqlite.database.execute(
      `INSERT INTO ${table}_enrollment VALUES (1, ?, ?, ?)`,
      [row.enabled, row.generation, row.device_epoch],
    );
  if (key)
    keychain.set(`com.orot.mobile.${identity}-authority.v1`, {
      username: `${identity}-authority`,
      password: JSON.stringify({ version: 1, generation: epoch, ...key }),
    });
  const app = { owner: start(scope, sqlite.database) };
  return {
    database: sqlite.database,
    restart: () => {
      app.owner = start(scope, sqlite.database);
    },
    settings: async () =>
      app.owner.readSettings((await app.owner.openOwner()) as never),
    saves: async () => Boolean(await app.owner.captureAdmission()),
    use: () => app.owner.captureAdmission(),
    turnOff: async () => (await app.owner.openOwner()).revoke(),
    turnOn: async () => (await app.owner.openOwner()).enable(live),
    row: async () =>
      (
        await sqlite.database.execute(
          `SELECT enabled, generation, device_epoch FROM ${table}_enrollment`,
        )
      ).rows[0] as Row | undefined,
    key: () => {
      const value = keychain.get(`com.orot.mobile.${identity}-authority.v1`);
      return value && (JSON.parse(value.password).status as Status);
    },
  };
}
