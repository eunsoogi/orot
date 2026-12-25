import '../../../test-support/mocks/safeArea';
import '../testSupport/mockDirectPhotoPorts';
import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { syntheticDirectJPEG } from '../../aiFeatures/integration/testSupport/directPhotoSendFixture';
import { t } from '../../i18n';
import { formatRecordingDuration } from '../../recording/recordingTypes';
import { expectPickerRailPlacement } from '../testSupport/expectPickerRailPlacement';
import { ConversationRecordingComposer } from '../ConversationRecordingComposer';
import { conversationDirectPhotoPorts as ports } from '../conversationDirectPhotoPorts';
import {
  directPhotoComposerFixture,
  onPickOCR,
  onSendText,
} from '../testSupport/directPhotoComposerFixture';

jest.mock('../useConversationRecordingAttachment', () => {
  const { useState } = jest.requireActual<typeof React>('react');
  const row = {
    kind: 'audio_recording',
    key: 'fixture-recording',
    id: 'fixture-recording',
    title: 'Synthetic recording',
    createdAt: '2026-02-01T00:00:00.000Z',
    recordingDurationMs: 45000,
  };
  const another = { ...row, id: 'fixture-rival', key: 'fixture-rival' };
  return {
    useConversationRecordingAttachment: () => {
      const [open, setOpen] = useState(false);
      const [selected, setSelected] = useState<typeof row | null>(null);
      return {
        enabled: true,
        open,
        selected,
        page: {
          rows: [row, another],
          loading: false,
          failed: false,
          more: false,
        },
        openPicker: () => setOpen(true),
        close: () => setOpen(false),
        pick: async (choice: typeof row) => {
          if (choice !== another) return;
          setOpen(false);
          setSelected(choice);
        },
        remove: () => setSelected(null),
        intercept: jest.fn(() => false),
      };
    },
  };
});

test('only one attachment owns the composer and removing it restores other actions', async () => {
  const fixture = await directPhotoComposerFixture();
  const send = jest.fn();
  const recording = () => screen.getByTestId('conversation-recording-choose');
  const photo = () => screen.getByRole('button', { name: '사진 첨부' });
  const textOnly = () =>
    screen.queryByRole('button', { name: '텍스트만 읽어 첨부' });
  try {
    await render(
      <ConversationRecordingComposer
        store={fixture.store}
        session={fixture.session()}
        ordinaryEntry
        photo={{ status: 'empty', onSelect: onPickOCR, onRemove: jest.fn() }}
        onChangeText={jest.fn()}
        send={send}
      />,
    );
    expect(recording()).toBeEnabled();
    await fireEvent.press(photo());
    expect(screen.getByTestId('conversation-photo-preview')).toBeTruthy();
    expect(recording()).toBeDisabled();
    await fireEvent.press(recording());
    expect(screen.queryByTestId('conversation-recording-options')).toBeNull();
    await fireEvent.press(
      screen.getByRole('button', { name: '첨부 사진 제거' }),
    );
    expect(recording()).toBeEnabled();
    await fireEvent.press(recording());
    expect(photo()).toBeDisabled();
    expect(screen.getByRole('header', { name: '저장된 녹음' })).toBeVisible();
    expect(screen.getByTestId('recording-library-list')).toBeVisible();
    expect(
      screen.getByTestId('recording-row-duration-fixture-recording'),
    ).toHaveTextContent(formatRecordingDuration(45000));
    expect(
      screen.getByTestId('recording-row-chevron-fixture-recording'),
    ).toBeVisible();
    expect(
      screen.queryByTestId('recording-playback-list-button-fixture-recording'),
    ).toBeNull();
    expect(
      screen.queryByTestId('recording-delete-fixture-recording'),
    ).toBeNull();
    expect(send).not.toHaveBeenCalled();
    await expectPickerRailPlacement(
      'conversation-recording-picker-sheet',
      'conversation-recording-actions',
    );
    expect(screen.getAllByText('Synthetic recording')).toHaveLength(2);
    await fireEvent.press(
      screen.getByTestId('recording-details-fixture-rival'),
    );
    expect(screen.getByTestId('conversation-recording-selection')).toBeTruthy();
    expect(photo()).toBeDisabled();
    expect(textOnly()).toBeNull();
    await fireEvent.press(photo());
    expect(ports.pick).toHaveBeenCalledTimes(1);
    expect(onPickOCR).not.toHaveBeenCalled();
    await fireEvent.press(
      screen.getByRole('button', { name: '선택한 녹음 제거' }),
    );
    expect(photo()).toBeEnabled();
    expect(textOnly()).toBeNull();
    expect(send).not.toHaveBeenCalled();
    expect(ports.grant).not.toHaveBeenCalled();
    expect(fixture.start).not.toHaveBeenCalled();
  } finally {
    fixture.close();
  }
});

test.each([
  'cancel',
  'switch then cancel',
  'switch then select',
  'switch then fail',
  'round trip then select',
] as const)(
  'preserves the owning drafts during a pending photo choice: %s',
  async mode => {
    jest.clearAllMocks();
    const f = await directPhotoComposerFixture();
    const original = f.session().id;
    const input = () => screen.getByTestId('rag-conversation-input');
    let finish!: (value: string | null) => void;
    let fail!: (error: Error) => void;
    const pending = new Promise<string | null>((resolve, reject) => {
      finish = resolve;
      fail = reject;
    });
    jest.mocked(ports.pick).mockReturnValueOnce(pending);
    try {
      f.store.setDraft(original, '첫 초안');
      await render(f.view);
      await fireEvent.press(screen.getByRole('button', { name: '사진 첨부' }));
      expect(ports.pick).toHaveBeenCalledTimes(1);
      if (mode !== 'cancel') {
        await act(() => {
          f.store.create();
          f.store.setDraft(f.session().id, '둘째 초안');
          if (mode === 'round trip then select') f.store.select(original);
        });
      }
      const active = f.session().id;
      const switched = mode.startsWith('switch');
      expect(active === original).toBe(!switched);
      const drafts = () =>
        f.store.getSnapshot().sessions.map(item => [item.id, item.draft]);
      const before = drafts();
      expect(before.map(row => row[1])).toEqual(
        mode === 'cancel' ? ['', '첫 초안'] : ['', '첫 초안', '둘째 초안'],
      );
      await act(async () => {
        if (mode === 'switch then fail') fail(new Error('Synthetic failure'));
        else finish(mode.endsWith('cancel') ? null : syntheticDirectJPEG);
        await pending.catch(() => undefined);
      });
      expect(f.session().id).toBe(active);
      expect(drafts()).toEqual(before);
      expect(input().props.value).toBe(switched ? '둘째 초안' : '첫 초안');
      expect(screen.queryByTestId('conversation-photo-preview')).toBeNull();
      expect(
        screen.queryByText(t('ragConversation.photo.imageInvalid')),
      ).toBeNull();
      expect(screen.getByRole('button', { name: '사진 첨부' })).toBeEnabled();
      expect(ports.authorization).not.toHaveBeenCalled();
      expect(ports.grant).not.toHaveBeenCalled();
      expect(onPickOCR).not.toHaveBeenCalled();
      expect(onSendText).not.toHaveBeenCalled();
      expect(f.start).not.toHaveBeenCalled();
      expect(f.ordinary).not.toHaveBeenCalled();
    } finally {
      f.close();
    }
  },
);
