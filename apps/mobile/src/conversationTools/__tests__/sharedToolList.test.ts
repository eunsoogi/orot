import { textRequests } from '../../aiFeatures/integration/testSupport/conversationToolOfferRequests';
import { voiceOfferSnapshot } from '../../aiFeatures/integration/testSupport/conversationToolOfferProbe';
import { conversationToolDeclarations } from '../conversationToolDeclarations';
import {
  featureToolLists,
  textToolList,
} from '../testSupport/featureToolLists';

/**
 * Every AI feature's real tool list, with a model that calls tools and no
 * search consent. A case marked `failing` still differs because the request
 * has nothing for some tool to act on, or because a save still waits for a
 * remote model. Jest fails a `failing` case as soon as it holds, so none can
 * stay marked.
 */
const declared = Object.values(conversationToolDeclarations);
const complete = declared
  .filter(
    tool => !(tool.requires as readonly string[]).includes('search-consent'),
  )
  .map(tool => tool.id as string)
  .sort();

test('every feature list holds only declared tools, each once, and no search', async () => {
  for (const [feature, build] of Object.entries(featureToolLists)) {
    const ids = await build();
    expect([feature, ids.length > 0]).toEqual([feature, true]);
    expect(new Set(ids).size).toBe(ids.length);
    expect(complete).toEqual(expect.arrayContaining([...ids]));
  }
});

test.failing.each(Object.keys(featureToolLists))(
  '%s offers the complete shared list',
  async feature => {
    expect([...(await featureToolLists[feature]!())].sort()).toEqual(complete);
  },
);

const sameListAnywhere = async (feature: string) => {
  const build = featureToolLists[feature]!;
  for (const toolCalling of [true, false])
    expect(await build({ toolCalling, remote: true })).toEqual(
      await build({ toolCalling, remote: false }),
    );
};
const sameList =
  '%s offers the same list to an on-device model and a cloud model';
// `conversationSaveTargets` still offers the current statement by an allowlist
// of cloud providers and has a separate on-device path.
const stillDiffers = ['typed Conversation'];
test.failing.each(stillDiffers)(sameList, sameListAnywhere);
// A call's model always runs in the cloud, so a call has no other side.
test.each(
  Object.keys(featureToolLists).filter(
    name => !name.includes('call') && !stillDiffers.includes(name),
  ),
)(sameList, sameListAnywhere);

test.failing(
  'the saves for what is on screen are the same for an on-device and a cloud model',
  async () => {
    const { observer, ...request } = textRequests['composer remote model']!;
    const [local, cloud] = await Promise.all(
      [false, true].map(remote => textToolList({ remote }, observer, request)),
    );
    expect(cloud).toEqual(local);
  },
);

test.failing('no declared tool depends on where the model runs', () => {
  for (const { id, requires } of declared)
    expect([id, requires]).not.toEqual([
      id,
      expect.arrayContaining(['on-device-model']),
    ]);
});

test.failing(
  'only tool calling and search consent decide what is offered',
  () => {
    const facts = new Set<string>(declared.flatMap(tool => tool.requires));
    expect([...facts].sort()).toEqual(['search-consent', 'tool-calling-model']);
    for (const { id, requires } of declared)
      expect([id, requires]).toEqual([
        id,
        expect.arrayContaining(['tool-calling-model']),
      ]);
  },
);

// A route that has no guided reads for such a model already offers nothing.
const guided = [
  'typed Conversation',
  'Conversation shortcut',
  'Visit Questions',
  'Disease Possibility',
  'Health Pattern Finder',
  'recording candidates',
  'recording recap',
];
test.failing.each(guided)(
  '%s offers no tool to a model that cannot call tools',
  async feature => {
    expect(await featureToolLists[feature]!({ toolCalling: false })).toEqual(
      [],
    );
  },
);
test('Daily Summary offers no tool to a model that cannot call tools', async () => {
  const daily = featureToolLists['Daily Summary']!;
  expect(await daily({ toolCalling: false })).toEqual([]);
  expect(await daily({ toolCalling: false, remote: true })).toEqual([]);
});

test('a call lists a search only with its search consent and the v5 consent to return results', () => {
  const search = declared
    .filter(({ requires }) =>
      (requires as readonly string[]).includes('search-consent'),
    )
    .map(({ id }) => id);
  const listed = (policy: string) =>
    voiceOfferSnapshot({ policy, search } as never).registered.filter(id =>
      (search as readonly string[]).includes(id),
    );
  expect(listed('common-tools-v3')).toEqual([]);
  expect(listed('common-tools-v4')).toEqual([]);
  expect(listed('common-tools-v5')).toEqual(search);
});
