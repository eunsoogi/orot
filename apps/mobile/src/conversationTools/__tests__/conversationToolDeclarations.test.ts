import { ko } from '../../i18n/ko';
import { projectConversationToolCatalog } from '../../aiFeatures/integration/conversationToolCatalog';
import { liveToolPolicyFrom } from '../../voiceConversation/liveConversationToolPolicy';
import {
  conversationToolDeclarations,
  type ConversationToolDeclarations,
} from '../conversationToolDeclarations';

const toolCopy = /^settings\.aiTools\.tool\.(.+)\.(name|description)$/u;

/** Both ways: each declaration needs name and description copy, and each
 * tool copy key must belong to a declaration. */
function copyDrift(declarations: ConversationToolDeclarations) {
  const copy = ko as Record<string, string>;
  const missing = Object.keys(declarations).flatMap(key =>
    ['name', 'description']
      .map(part => `settings.aiTools.tool.${key}.${part}`)
      .filter(copyKey => !copy[copyKey]),
  );
  const orphaned = Object.keys(copy).filter(copyKey => {
    const key = toolCopy.exec(copyKey)?.[1];
    return key !== undefined && !Object.hasOwn(declarations, key);
  });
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

test('adding a declaration adds its row and Live policy entry', () => {
  const base = project(conversationToolDeclarations);
  const added = project({
    ...conversationToolDeclarations,
    syntheticRead: {
      id: 'synthetic-read',
      kind: 'read',
      live: 'registered',
      group: 'memory',
    },
    syntheticWrite: {
      id: 'synthetic-write',
      kind: 'action',
      live: 'write-action-pending',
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
    live: 'pending',
  });
  expect(added.registered).toEqual([...base.registered, 'synthetic-read']);
  expect(added.catalog.liveUnavailable).toBe(base.catalog.liveUnavailable + 1);
  expect(added.catalog.livePending).toBe(base.catalog.livePending + 1);
  // Copy is still required: a declaration without it is reported.
  expect(
    copyDrift({
      ...conversationToolDeclarations,
      syntheticRead: {
        id: 'synthetic-read',
        kind: 'read',
        live: 'registered',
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

test('changing kind or Live state changes the row, counts and Live lists', () => {
  const base = project(conversationToolDeclarations);
  const { heartRate, answer } = conversationToolDeclarations;
  const declarations: ConversationToolDeclarations = {
    ...conversationToolDeclarations,
    heartRate: { ...heartRate, live: 'registered' },
    answer: { ...answer, kind: 'read', live: 'write-action-pending' },
  };
  const changed = project(declarations);
  const row = (id: string) => changed.rows.find(item => item.id === id);
  expect(row(heartRate.id)?.live).toBe('available');
  expect(row(answer.id)).toMatchObject({ kind: 'read', live: 'pending' });
  expect(changed.registered).toContain(heartRate.id);
  expect(base.registered).not.toContain(heartRate.id);
  expect(liveToolPolicyFrom(declarations).policy[answer.id]).toEqual({
    kind: 'read',
    live: 'write-action-pending',
  });
  expect(changed.catalog.liveUnavailable).toBe(
    base.catalog.liveUnavailable - 1,
  );
  expect(changed.catalog.livePending).toBe(base.catalog.livePending + 1);
});

test('a declaration without a Settings group does not compile', () => {
  const incomplete = {
    // @ts-expect-error A declaration must name its Settings group.
    synthetic: { id: 'synthetic', kind: 'read', live: 'registered' },
  } satisfies ConversationToolDeclarations;
  expect(incomplete).toBeDefined();
});
