// #3144: a conversation preview, a completed answer and a saved answer in
// Memory are validated when they are written and shown as saved afterwards.
// Display reads apply access only; reads that feed a new answer stay strict.
import * as artifactFreshness from '../conversationArtifactFreshness';
import { withoutSavedReportChecks } from '../testSupport/withoutSavedReportChecks';
import {
  answer,
  conversationDisplayScene as scene,
  fragment,
  identity,
} from '../testSupport/conversationDisplayScene';

test('preview, completed answer and saved answer display make no validation call', async () => {
  const f = await scene();
  try {
    // Every content, evidence, record, period and calendar check is replaced
    // by a promise that never settles; a display that awaited one would hang.
    const shown = await withoutSavedReportChecks(f.show);
    expect(shown).toEqual([fragment, answer, answer]);
    // Reopening shows the same values with the same zero checks.
    expect(await withoutSavedReportChecks(f.show)).toEqual(shown);
  } finally {
    f.close();
  }
});

test('display does not wait for or re-read evidence after an aggregate-only change', async () => {
  const f = await scene();
  try {
    // #3142: the answer cites the period, not this row.
    await f.repository.delete('health_observation', f.inside.id);
    const [, completion, saved] = await withoutSavedReportChecks(f.show);
    expect([completion, saved]).toEqual([answer, answer]);
  } finally {
    f.close();
  }
});

test('reads that reuse the saved answer as model input stay strict', async () => {
  const f = await scene();
  try {
    const strict = jest.spyOn(
      artifactFreshness,
      'assertConversationArtifactCurrent',
    );
    try {
      expect((await f.reopened.read(identity.messageId))?.answer).toBe(answer);
      expect(strict).toHaveBeenCalled();
      strict.mockClear();
      await f.show();
      expect(strict).not.toHaveBeenCalled();
    } finally {
      strict.mockRestore();
    }
  } finally {
    f.close();
  }
});

test('hiding or removing the conversation still withdraws every display', async () => {
  const hidden = await scene();
  try {
    await hidden.store.hideSession('session', 0);
    expect(await withoutSavedReportChecks(hidden.show)).toEqual([
      null,
      null,
      null,
    ]);
  } finally {
    hidden.close();
  }
  const removed = await scene();
  try {
    await removed.store.deleteSession('session');
    expect(await withoutSavedReportChecks(removed.show)).toEqual([
      null,
      null,
      null,
    ]);
  } finally {
    removed.close();
  }
});

test('an explicitly deleted answer is no longer shown as completed or saved', async () => {
  const f = await scene();
  try {
    await f.database.execute(
      'INSERT INTO conversation_deleted_artifacts (id) VALUES (?)',
      [identity.messageId],
    );
    const [, completion, saved] = await withoutSavedReportChecks(f.show);
    expect([completion, saved]).toEqual([null, null]);
  } finally {
    f.close();
  }
});
