import { screen } from '@testing-library/react-native';
import { t } from '../../i18n';
import type { ComposerDocument } from '../composerDocuments';
import type { HealthRecordPickerFixture } from './healthRecordPickerHarness';

/** One pre-dispatch refusal must not clear the exact composer choice or publish a second error. */
export function expectRefusedHealthAttachment(
  fixture: HealthRecordPickerFixture,
  alert: jest.SpyInstance,
  pinned: ComposerDocument<'health'>,
  originalRecords: ComposerDocument<'health'>['pin']['records'],
  originalDraft: string,
) {
  const documents = fixture.store.directPhotoDrafts.documents;
  expect(alert.mock.calls).toEqual([[t('ragConversation.health.tooLarge')]]);
  expect(fixture.boundary.confirm).not.toHaveBeenCalled();
  expect(fixture.authorize).not.toHaveBeenCalled();
  expect(fixture.ragRunner).not.toHaveBeenCalled();
  expect(fixture.generate).not.toHaveBeenCalled();
  expect(fixture.send).toHaveBeenCalledTimes(1);
  expect(documents.find('health')).toBe(pinned);
  expect(documents.find('health')!.pin.records).toBe(originalRecords);
  expect(screen.getByTestId('conversation-health-selection')).toBeVisible();
  expect(screen.getByTestId('rag-conversation-input')).toHaveProp(
    'value',
    originalDraft,
  );
  const session = fixture.store.getSnapshot().sessions[0]!;
  expect(session.error).toBe('');
  expect(screen.queryByText(t('ragConversation.unavailable'))).toBeNull();
  expect(screen.queryByText(t('ragConversation.health.tooLarge'))).toBeNull();
  expect(session.pendingMessage).toBeNull();
  expect(session.messages).toEqual([
    expect.objectContaining({
      role: 'user',
      content: originalDraft,
      failed: true,
    }),
  ]);
}

/** A new, smaller choice can complete through the same selected model. */
export async function expectSmallerHealthAttachmentAnswered(
  fixture: HealthRecordPickerFixture,
  alert: jest.SpyInstance,
) {
  expect(fixture.boundary.confirm).toHaveBeenCalledTimes(1);
  expect(fixture.ragRunner).toHaveBeenCalledTimes(1);
  expect(await fixture.send.mock.results[1]!.value).toMatchObject({
    status: 'answer',
  });
  expect(fixture.generate).toHaveBeenCalled();
  expect(alert.mock.calls).toEqual([[t('ragConversation.health.tooLarge')]]);
}

/** An actual model refusal remains a distinct visible error, not the preflight notice. */
export function expectProviderContextRefusal(
  fixture: HealthRecordPickerFixture,
  alert: jest.SpyInstance,
) {
  expect(fixture.boundary.confirm).toHaveBeenCalledTimes(1);
  expect(fixture.generate).toHaveBeenCalledTimes(1);
  expect(fixture.ragRunner).toHaveBeenCalledTimes(1);
  expect(alert).not.toHaveBeenCalled();
  expect(fixture.store.getSnapshot().sessions[0]!.error).toBe(
    t('ragConversation.possibilityContextLimit'),
  );
  expect(
    screen.getAllByText(t('ragConversation.possibilityContextLimit')),
  ).toHaveLength(1);
  expect(screen.queryByText(t('ragConversation.unavailable'))).toBeNull();
  expect(screen.getByTestId('conversation-health-selection')).toBeVisible();
}
