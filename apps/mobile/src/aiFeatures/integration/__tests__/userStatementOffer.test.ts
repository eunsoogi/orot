import {
  conversationToolDeclarations,
  conversationToolIds as ids,
} from '../../../conversationTools/conversationToolDeclarations';
import { prepareTextOffer } from '../testSupport/conversationPreparedOffer';
import {
  composer,
  remote,
  selection,
} from '../testSupport/conversationToolOfferRequests';

const statements: string[] = [
  ids.ordinaryMemory,
  ids.statedMemory,
  ids.currentStatement,
  ids.priorStatement,
];

/** The statement saves one plain typed request is offered on this model. An
 * earlier statement replaces the history save on the on-device model. */
async function offered(
  providerId: string,
  change: {
    readonly priorStatement?: boolean;
    readonly withoutToolCalling?: boolean;
    readonly owner?: string;
  } = {},
) {
  const apple = providerId === selection.providerId;
  const modelId = apple ? selection.modelId : remote().modelId;
  const model = { providerId, modelId };
  const observer = composer();
  const { actions } = await prepareTextOffer({
    ...change,
    remote: !apple,
    remoteMemory: true,
    syntheticProviderId: apple ? undefined : providerId,
    observer: {
      ...observer,
      expectedConversationModel: { ...model, isCurrent: () => true },
      templateProposalOwner: {
        ...observer.templateProposalOwner!,
        ...model,
        providerId: change.owner ?? providerId,
      },
    },
  });
  return actions.filter(id => statements.includes(id)).sort();
}

const others = ['chatgpt-plan:synthetic', 'synthetic-tools'];

test.each(others)(
  'offers all four saves of the user’s words with %s',
  async providerId => {
    expect(await offered(providerId, { priorStatement: true })).toEqual(
      [...statements].sort(),
    );
    // Nothing earlier was said, so there is no earlier statement to save.
    expect(await offered(providerId)).toEqual(
      statements.filter(id => id !== ids.priorStatement).sort(),
    );
  },
);

test('the on-device model is offered what it had', async () => {
  const { providerId } = selection;
  expect(await offered(providerId)).toEqual(
    [ids.ordinaryMemory, ids.statedMemory, ids.currentStatement].sort(),
  );
  expect(await offered(providerId, { priorStatement: true })).toEqual(
    [ids.ordinaryMemory, ids.priorStatement, ids.currentStatement].sort(),
  );
});

test('the owner must prove the selected model, and the model must call tools', async () => {
  const request = { priorStatement: true };
  expect(
    await offered('synthetic-tools', { ...request, owner: 'other' }),
  ).toEqual([ids.statedMemory]);
  for (const id of [ids.currentStatement, ids.priorStatement])
    expect(
      await offered('synthetic-tools', {
        ...request,
        withoutToolCalling: true,
      }),
    ).not.toContain(id);
});

test('no statement save declares a provider', () => {
  for (const { id, requires } of Object.values(conversationToolDeclarations))
    if (statements.includes(id))
      expect(requires).not.toContain('on-device-model');
});
