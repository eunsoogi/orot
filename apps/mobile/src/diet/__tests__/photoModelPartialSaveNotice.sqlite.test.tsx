import { mealPhotoSettingsFixture } from '../testSupport/mealPhotoSettingsFixture';
import { screen, waitFor } from '@testing-library/react-native';
import {
  inferenceConsentReceipts,
  resetInferenceConsentReceipts,
} from '../../storage/inferenceConsentStorage';
import {
  expectReopenedMealPhotoChoice,
  expectPhotoModelPostCommitFeedback,
  installMealPhotoReceiptProofFixture,
} from '../testSupport/mealPhotoReceiptProofFixture';
import { apiKeyCredentialStore } from '../../providers/apiKey/apiKeyCredentialStore';
import { apiKeyProviderDescriptor } from '../../providers/apiKey/apiKeyProviderRegistry';
import { unifiedConsentChoicesStore } from '../../storage/unifiedConsentChoices';
import { dietClassificationModelStore } from '../dietClassificationModel';
import { mealMenuClassificationModelStore } from '../mealMenuClassificationModel';
import {
  appleOption,
  pairOf,
  saveModels,
  saveModelsAs,
} from '../testSupport/modelSettingsPage';

jest.mock('../../agent/execution/overseasTransferSelection', () =>
  jest.requireActual('../../agent/execution/overseasTransferSelection'),
);
let f: Awaited<ReturnType<typeof mealPhotoSettingsFixture>>;
let proof: ReturnType<typeof installMealPhotoReceiptProofFixture>;
beforeAll(async () => {
  f = await mealPhotoSettingsFixture();
});
beforeEach(async () => {
  await f.reset();
  proof = installMealPhotoReceiptProofFixture(f.database);
  await resetInferenceConsentReceipts();
  await unifiedConsentChoicesStore.choose({ overseasTransfer: false });
});
afterAll(() => f.end());
const partial =
  'AI 선택은 저장했지만 식단 사진 전송 동의를 저장하지 못했어요. 다시 시도해 주세요.';
const receipts = async () =>
  (await f.database.execute('SELECT * FROM inference_consent_receipts')).rows;
test.each([
  ['menu', false, 0],
  ['diet', false, 0],
  ['menu', true, 0],
  ['menu', true, 1],
  ['diet', true, 0],
  ['diet', true, 1],
] as const)(
  'persisted selection after %s consent fails: joined=%s, insert after %i',
  async (kind, joined, kept) => {
    const previous =
      kind === 'menu' ? await f.connect('gemini-api') : appleOption;
    const next = await f.connect('anthropic-api');
    const store =
      kind === 'menu'
        ? mealMenuClassificationModelStore
        : dietClassificationModelStore;
    const other =
      kind === 'menu'
        ? dietClassificationModelStore
        : mealMenuClassificationModelStore;
    await saveModelsAs(previous, store);
    if (joined) await saveModelsAs(next, other);
    expect(await store.loadStrict()).toEqual(pairOf(previous));
    expect(await receipts()).toEqual([]);
    const view = await f.choosePanel(kind, next);
    await f.confirm();
    await f.sheet();
    await proof.refuseReceiptAfter(kept);
    let shown: string | undefined;
    try {
      await f.allow();
      const alert = await screen.findByRole('alert');
      shown = alert.props.children;
      expect(await store.loadStrict()).toEqual(pairOf(next));
      expect(await receipts()).toEqual([]);
      expect(await unifiedConsentChoicesStore.read()).toMatchObject({
        overseasTransfer: false,
      });
      await f.addMeal('report-' + kind + '-' + joined + '-' + kept);
      expect(
        await f.findMenu(
          'report-' + kind + '-' + joined + '-' + kept,
          'manual',
        ),
      ).not.toBe('ready');
      if (kind === 'diet' || joined) expect(await f.sortDay()).toEqual([]);
      expect(f.requests).toEqual([]);
    } finally {
      await proof.acceptReceipts();
    }
    await view.unmount();
    await expectReopenedMealPhotoChoice(kind, previous, next);
    const retry = await f.choosePanel(kind, next);
    await f.confirm();
    await f.sheet();
    await f.allow();
    await waitFor(() => expect(screen.queryByTestId(saveModels)).toBeNull());
    expect(await store.loadStrict()).toEqual(pairOf(next));
    expect(await receipts()).toHaveLength(joined ? 2 : 1);
    expect(f.requests).toEqual([]);
    await retry.unmount();
    expect(shown).toBe(partial);
  },
);

const generic = 'AI 선택을 저장하지 못했어요. 다시 시도해 주세요.';
test.each([
  'choice',
  'before-callback',
  'post-commit',
  'post-commit-unconfirmed',
  'unconfirmed',
  'unreadable',
  'present',
  'detached',
  'newer-choice',
  'changed-credential',
  'other-part',
  'mixed-parts',
  'cancel',
] as const)('not the known new-choice receipt failure: %s', async mode => {
  const next = await f.connect('anthropic-api');
  const gemini = await f.connect('gemini-api');
  const previous = appleOption;
  const store = mealMenuClassificationModelStore;
  await saveModelsAs(previous, store);
  if (mode === 'other-part' || mode === 'mixed-parts')
    await saveModelsAs(next, dietClassificationModelStore);
  // Different recipient: the other model uses its own separate missing part.
  const selected =
    mode === 'other-part' || mode === 'mixed-parts' ? gemini : next;
  const view = await f.choosePanel('menu', selected);
  await f.confirm();
  await f.sheet();
  const insertionFailure = [
    'unconfirmed',
    'unreadable',
    'present',
    'detached',
    'newer-choice',
    'changed-credential',
    'mixed-parts',
  ].includes(mode);
  if (insertionFailure) await proof.refuseReceiptAfter(0);
  if (mode === 'choice')
    jest
      .spyOn(store, 'replaceOwned')
      .mockRejectedValueOnce(new Error('choice failed'));
  if (
    mode === 'before-callback' ||
    mode === 'other-part' ||
    mode === 'mixed-parts'
  )
    jest
      .mocked(inferenceConsentReceipts.save)
      .mockRejectedValueOnce(new Error('grant unavailable'));
  if (
    mode === 'detached' ||
    mode === 'newer-choice' ||
    mode === 'changed-credential'
  )
    proof.afterFailedSave(async () => {
      if (mode === 'detached') proof.control.currentOwner = false;
      else if (mode === 'changed-credential')
        await apiKeyCredentialStore(
          apiKeyProviderDescriptor('anthropic-api')!,
        ).removeKey();
      else await saveModelsAs(previous, store);
    });
  const postCommit =
    mode === 'post-commit' || mode === 'post-commit-unconfirmed';
  if (
    postCommit ||
    mode === 'unconfirmed' ||
    mode === 'unreadable' ||
    mode === 'present'
  )
    proof.control.fault = mode;
  try {
    if (mode === 'cancel') {
      await f.cancel();
      expect(screen.queryByRole('alert')).toBeNull();
    } else {
      await f.allow();
      if (postCommit) await expectPhotoModelPostCommitFeedback(mode, generic);
      else expect(await screen.findByRole('alert')).toHaveTextContent(generic);
    }
    expect(await store.loadStrict()).toEqual(
      pairOf(
        mode === 'choice' || mode === 'cancel' || mode === 'newer-choice'
          ? previous
          : selected,
      ),
    );
    expect(await receipts()).toHaveLength(
      postCommit || mode === 'present' || mode === 'other-part' ? 1 : 0,
    );
    expect(f.requests).toEqual([]);
  } finally {
    proof.control.fault = 'none';
    if (insertionFailure) await proof.acceptReceipts();
    if (mode === 'choice') jest.mocked(store.replaceOwned).mockRestore();
    await view.unmount();
  }
});
test.each([true, false])(
  'a separate photo receipt stays valid or succeeds after the own failure: previously saved=%s',
  async priorStored => {
    const next = await f.connect('anthropic-api');
    const previous = await f.connect('gemini-api');
    if (priorStored) {
      const day = await f.choosePanel('diet', next);
      await f.confirm();
      await f.sheet();
      await f.allow();
      await waitFor(() => expect(screen.queryByTestId(saveModels)).toBeNull());
      await day.unmount();
      await saveModelsAs(previous, mealMenuClassificationModelStore);
    } else {
      await saveModelsAs(previous, mealMenuClassificationModelStore);
      await saveModelsAs(appleOption, dietClassificationModelStore);
    }
    const prior = await receipts();
    expect(prior).toHaveLength(priorStored ? 1 : 0);
    const kind = priorStored ? 'menu' : 'diet';
    const store = priorStored
      ? mealMenuClassificationModelStore
      : dietClassificationModelStore;
    const view = await f.choosePanel(kind, next);
    await f.confirm();
    await f.sheet();
    await proof.refuseReceiptAfter(0);
    if (!priorStored) proof.control.fault = 'first-insert';
    try {
      await f.allow();
      expect(await screen.findByRole('alert')).toHaveTextContent(partial);
      expect(await receipts()).toHaveLength(1);
      if (priorStored) expect(await receipts()).toEqual(prior);
      expect(await store.loadStrict()).toEqual(pairOf(next));
      expect(f.requests).toEqual([]);
    } finally {
      await proof.acceptReceipts();
      await view.unmount();
    }
  },
);
