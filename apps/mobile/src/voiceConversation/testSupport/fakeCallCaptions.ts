import { act } from '@testing-library/react-native';
import type { ObservedVoiceCaptionLine } from '../observedVoiceCaptions';
import {
  emitFakeLiveCaption,
  emitFakeLiveSpeech,
} from './fakeLiveCommonEvents';
import type { fakeLiveCommonNative } from './fakeLiveCommonNative';

type Role = ObservedVoiceCaptionLine['role'];

/** The caption record native keeps for one open call. As in native, following
 * fragments of one speaker join one line, and the record also holds what the
 * display never received (`shown: false`). */
export function fakeCallCaptions({
  native,
  callId,
}: {
  readonly native: ReturnType<typeof fakeLiveCommonNative>;
  readonly callId: string;
}) {
  const lines: { order: number; role: Role; text: string }[] = [];
  const record: { truncated?: true } = {};
  native.readLiveCallCaptions.mockImplementation(async id =>
    id === callId && lines.length
      ? {
          callId,
          status: 'observed_incomplete',
          lines: lines.map(line => ({ ...line })),
          ...record,
        }
      : null,
  );
  const hear = (role: Role, text: string, shown = true) =>
    act(async () => {
      const last = lines.at(-1);
      if (last?.role === role) last.text += text;
      else lines.push({ order: lines.length + 1, role, text });
      if (role === 'assistant') emitFakeLiveSpeech(callId);
      if (shown) emitFakeLiveCaption(callId, role, lines.at(-1)!.text);
    });
  return {
    user: (text: string, shown?: boolean) => hear('user', text, shown),
    assistant: (text: string, shown?: boolean) =>
      hear('assistant', text, shown),
    /** The record reached its bound and stopped. */
    truncate() {
      record.truncated = true;
    },
  };
}
