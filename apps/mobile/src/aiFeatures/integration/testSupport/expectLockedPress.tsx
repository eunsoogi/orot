import type { ReactElement } from 'react';
import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { t } from '../../../i18n';
import type { LockedPhone } from './lockedPhone';

const tree = () => JSON.stringify(screen.toJSON());
const opened = () => screen.queryByTestId('ai-feature-source-content');
const terminal = () =>
  opened() ??
  screen.queryByText(t('aiFeatures.source.unavailable')) ??
  screen.queryByTestId('ai-feature-source-missing') ??
  screen.queryByTestId('ai-feature-source-changed');

/** Supplies the real detail header receipt, not the enclosing route layout. */
export async function revealSourceDetailHeader() {
  const header =
    screen.queryByTestId('ai-feature-source-content-start') ??
    screen.queryByTestId('ai-feature-source-heading');
  if (!header) return false;
  await fireEvent(header, 'layout', {
    nativeEvent: { layout: { x: 0, y: 0, width: 280, height: 18 } },
  });
  return true;
}

/** Mounts the source and supplies the same layout receipt as the native
 * heading or sheet. These host fixtures exercise the real SQLite read, not
 * the production fallback timer (covered by EvidenceSourceDetailPresentation).
 * Awaiting the event also lets the renderer commit the reader's result before
 * asserting it, without racing a separate wall-clock poll. */
async function press(source: ReactElement) {
  const view = await render(source);
  // A parent may already have settled without opening the detail at all.
  if (!terminal()) await revealSourceDetailHeader();
  expect(terminal()).toBeTruthy();
  return view;
}

/** A source that is open stays as it is through a lock, and opens in a new app.
 * `photo` waits for the stored photo, which comes after the text. */
export async function expectOpenSourceStays(
  phone: LockedPhone,
  source: ReactElement,
  photo = false,
) {
  const view = await press(source);
  expect(opened()).toBeTruthy();
  if (photo) await screen.findByTestId('ai-feature-source-conversation-photo');
  const shown = tree();
  await phone.lock();
  expect(tree()).toBe(shown);
  await phone.unlock();
  expect(tree()).toBe(shown);
  await view.unmount();
}

/** A press while the device is locked reads nothing and says so. A lock during
 * the read of a press says the same, and never that the source is missing or
 * changed. After the unlock the same source opens: with the retry, if there is
 * one, and by a new press. */
export async function expectLockedPress(
  phone: LockedPhone,
  source: ReactElement,
  photo = false,
) {
  for (const refusing of [false, true])
    for (const during of [false, true]) {
      phone.refusing = refusing;
      if (!during) await phone.lock();
      phone.reads = 0;
      if (during) phone.lockAtRead = 1;
      const view = await press(source);
      expect(screen.getByText(t('aiFeatures.source.unavailable'))).toBeTruthy();
      expect(opened()).toBeNull();
      if (during) expect(phone.lockAtRead).toBeUndefined();
      else expect(phone.reads).toBe(0);
      await phone.unlock();
      phone.refusing = false;
      const retry = screen.queryByTestId('ai-feature-source-retry');
      if (retry) {
        await fireEvent.press(retry);
        await waitFor(() => expect(opened()).toBeTruthy());
      }
      await view.unmount();
      await expectOpenSourceStays(phone, source, photo);
    }
}
