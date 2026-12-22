import { ko } from '../../i18n/ko';
import { projectConversationToolCatalog } from '../../aiFeatures/integration/conversationToolCatalog';
import { liveToolPolicyFrom } from '../../voiceConversation/liveConversationToolPolicy';
import {
  conversationToolDeclarations,
  type ConversationToolDeclarations,
} from '../conversationToolDeclarations';

const toolCopyPrefix = 'settings.aiTools.tool.';
/** The only copy parts the Settings row reads for a declared tool. */
const toolCopyParts = ['name', 'description'] as const;

/** Both ways: each declaration needs name and description copy, and every
 * key under the tool copy prefix must be one of those parts of a declared
 * tool. Another suffix or an undeclared tool is orphaned. */
function copyDrift(
  declarations: ConversationToolDeclarations,
  copy: Readonly<Record<string, string>> = ko,
) {
  const owned = Object.keys(declarations).flatMap(key =>
    toolCopyParts.map(part => `${toolCopyPrefix}${key}.${part}`),
  );
  const missing = owned.filter(copyKey => !copy[copyKey]);
  const ownedSet = new Set(owned);
  const orphaned = Object.keys(copy).filter(
    copyKey => copyKey.startsWith(toolCopyPrefix) && !ownedSet.has(copyKey),
  );
  return { missing, orphaned };
}

/** A synthetic Live registration that follows the declared policy. */
function project(declarations: ConversationToolDeclarations) {
  const { registered, searchGated } = liveToolPolicyFrom(declarations);
  const catalog = projectConversationToolCatalog(declarations, [
    ...registered,
    ...searchGated,
  ]);
  const rows = catalog.groups.flatMap(({ group, tools }) =>
    tools.map(tool => ({ group, ...tool })),
  );
  return { catalog, rows, registered, searchGated };
}

test('every declaration has copy and every tool copy has a declaration', () => {
  expect(copyDrift(conversationToolDeclarations)).toEqual({
    missing: [],
    orphaned: [],
  });
});

test('every settings.aiTools.tool key must be owned by a declaration', () => {
  const extra = (keys: string[]) =>
    copyDrift(conversationToolDeclarations, {
      ...ko,
      ...Object.fromEntries(keys.map(key => [key, '합성 문구'])),
    }).orphaned;
  // An undeclared tool, with standard or any other suffix.
  expect(extra(['settings.aiTools.tool.removed.hint'])).toEqual([
    'settings.aiTools.tool.removed.hint',
  ]);
  expect(extra(['settings.aiTools.tool.removed.name'])).toEqual([
    'settings.aiTools.tool.removed.name',
  ]);
  // A declared tool with a suffix the catalog never reads.
  expect(
    extra([
      'settings.aiTools.tool.health.hint',
      'settings.aiTools.tool.health.name.extra',
      'settings.aiTools.tool.health',
    ]),
  ).toEqual([
    'settings.aiTools.tool.health.hint',
    'settings.aiTools.tool.health.name.extra',
    'settings.aiTools.tool.health',
  ]);
  // Standard keys of declared tools, and keys outside the prefix, stay owned.
  expect(
    extra(['settings.aiTools.tool.health.name', 'settings.aiTools.intro']),
  ).toEqual([]);
});

test('adding a declaration adds its row and Live policy entry', () => {
  const base = project(conversationToolDeclarations);
  const added = project({
    ...conversationToolDeclarations,
    syntheticRead: {
      id: 'synthetic-read',
      kind: 'read',
      requires: [],
      group: 'memory',
    },
    syntheticWrite: {
      id: 'synthetic-write',
      kind: 'action',
      requires: ['finalized-user-request'],
      group: 'save',
    },
  });
  const memory = added.catalog.groups.find(group => group.group === 'memory');
  expect(memory?.tools.at(-1)).toEqual({
    id: 'synthetic-read',
    copyKey: 'syntheticRead',
    kind: 'read',
    text: 'available',
    live: 'available',
  });
  expect(added.rows.find(row => row.id === 'synthetic-write')).toMatchObject({
    group: 'save',
    kind: 'action',
    text: 'available',
    // Not offered on a voice call yet: being prepared there.
    live: 'pending',
  });
  expect(added.registered).toEqual([...base.registered, 'synthetic-read']);
  expect(added.catalog.livePending).toBe(base.catalog.livePending + 1);
  // Copy is still required: a declaration without it is reported.
  expect(
    copyDrift({
      ...conversationToolDeclarations,
      syntheticRead: {
        id: 'synthetic-read',
        kind: 'read',
        requires: [],
        group: 'memory',
      },
    }).missing,
  ).toEqual([
    'settings.aiTools.tool.syntheticRead.name',
    'settings.aiTools.tool.syntheticRead.description',
  ]);
});

test('removing a declaration removes its row, policy entry and copy check', () => {
  const { literature, ...rest } = conversationToolDeclarations;
  const removed = project(rest);
  expect(removed.rows.map(row => row.id)).not.toContain(literature.id);
  expect(liveToolPolicyFrom(rest).policy).not.toHaveProperty([literature.id]);
  expect(removed.searchGated).not.toContain(literature.id);
  // Copy left behind for the removed tool fails the copy check.
  expect(copyDrift(rest)).toEqual({
    missing: [],
    orphaned: [
      'settings.aiTools.tool.literature.name',
      'settings.aiTools.tool.literature.description',
    ],
  });
});

test('changing kind or preconditions changes the row, counts and Live lists', () => {
  const base = project(conversationToolDeclarations);
  const { recordingTranscript, statedMemory } = conversationToolDeclarations;
  const declarations: ConversationToolDeclarations = {
    ...conversationToolDeclarations,
    recordingTranscript: {
      ...recordingTranscript,
      requires: ['prior-user-statement'],
    },
    statedMemory: { ...statedMemory, kind: 'read', requires: [] },
  };
  const changed = project(declarations);
  const row = (id: string) => changed.rows.find(item => item.id === id);
  // The builder's reason picks the state; its name never reaches the row.
  expect(row(recordingTranscript.id)?.live).toBe('pending');
  expect(row(statedMemory.id)).toMatchObject({
    kind: 'read',
    live: 'available',
  });
  expect(changed.registered).toContain(statedMemory.id);
  expect(base.registered).not.toContain(statedMemory.id);
  expect(changed.registered).not.toContain(recordingTranscript.id);
  expect(base.registered).toContain(recordingTranscript.id);
  expect(
    liveToolPolicyFrom(declarations).policy[recordingTranscript.id],
  ).toEqual({
    kind: 'read',
    live: 'prior-user-statement',
  });
  expect(changed.catalog.livePending).toBe(base.catalog.livePending);
});

test('a declaration without a Settings group does not compile', () => {
  const incomplete = {
    // @ts-expect-error A declaration must name its Settings group.
    synthetic: { id: 'synthetic', kind: 'read', requires: [] },
  } satisfies ConversationToolDeclarations;
  expect(incomplete).toBeDefined();
});
