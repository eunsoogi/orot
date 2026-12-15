import { fireEvent, render, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import type { TestInstance, TestNode } from 'test-renderer';
import { createAppointmentStore } from '../../../test-support/appointmentStore';
import { t } from '../../i18n';
import {
  expectInside,
  expectSharedPageHeading,
} from '../../layout/testSupport/pageHeadingTestSupport';
import AppointmentsScreen from '../AppointmentsScreen';

test('uses the Settings page title and gutter inside the appointment scroll', async () => {
  const store = createAppointmentStore();
  await render(<AppointmentsScreen repository={store.repository} />);

  await screen.findByTestId('appointments-empty');
  const title = screen.getByTestId('appointments-title');
  expectSharedPageHeading(title, t('appointments.title'));
  // The title scrolls with the list because the route scroll owner contains it.
  const scroll = screen.getByTestId('appointments-scroll');
  expectInside(title, scroll);
  // A direct scroll owner adds the shared 20pt/24pt gutter to the shell clearance once.
  expect(StyleSheet.flatten(scroll.props.contentContainerStyle)).toMatchObject({
    paddingTop: 24,
    paddingLeft: 20,
    paddingRight: 20,
  });
});

test('keeps the editor title outside the form card at the shared gutter', async () => {
  const store = createAppointmentStore();
  await render(<AppointmentsScreen repository={store.repository} />);
  await screen.findByTestId('appointments-empty');
  await fireEvent.press(screen.getByTestId('appointment-add'));

  const title = screen.getByTestId('appointment-form-title');
  expectSharedPageHeading(title, t('appointments.form.newTitle'));
  const scroll = screen.getByTestId('appointments-scroll');
  const card = screen.getByTestId('appointment-form');
  // Between the title and the scroll, no card, padding or border offsets it,
  // so only the scroll's shared 20/24 gutter places it, like the list title.
  const offsets = ['padding', 'paddingTop', 'paddingLeft', 'paddingHorizontal'];
  let node = title.parent;
  while (node && node !== scroll) {
    expect(node).not.toBe(card);
    const style = StyleSheet.flatten(node.props.style) ?? {};
    for (const key of offsets) expect(style).not.toHaveProperty(key);
    expect(style.borderWidth ?? 0).toBe(0);
    node = node.parent;
  }
  expect(node).toBe(scroll);
  expect(StyleSheet.flatten(scroll.props.contentContainerStyle)).toMatchObject({
    paddingTop: 24,
    paddingLeft: 20,
    paddingRight: 20,
  });
  // The card keeps its own padding and border for the fields.
  expect(StyleSheet.flatten(card.props.style)).toMatchObject({
    padding: 16,
    borderWidth: 1,
  });
});

/** The first text in the scroll, in render order. */
function firstScrollText() {
  const first = (node: TestNode): TestInstance | undefined => {
    if (typeof node === 'string') return undefined;
    if (node.type === 'Text') return node;
    for (const child of node.children) {
      const found = first(child);
      if (found) return found;
    }
    return undefined;
  };
  return first(screen.getByTestId('appointments-scroll'));
}

test('keeps the editor title first above a validation error', async () => {
  const store = createAppointmentStore();
  await render(<AppointmentsScreen repository={store.repository} />);
  await screen.findByTestId('appointments-empty');
  await fireEvent.press(screen.getByTestId('appointment-add'));
  await fireEvent.press(screen.getByTestId('appointment-save'));

  const error = screen.getByTestId('appointment-error');
  expect(error).toHaveTextContent(t('appointments.validation.clinicRequired'));
  expect(error.props.accessibilityRole).toBe('alert');
  const title = screen.getByTestId('appointment-form-title');
  expect(firstScrollText()).toBe(title);
  expectSharedPageHeading(title, t('appointments.form.newTitle'));
  expect(store.repository.create).not.toHaveBeenCalled();
});

test('keeps the title first above the save notice when editing again', async () => {
  const store = createAppointmentStore([
    {
      id: 'synthetic-visit',
      effectiveAt: '2099-01-02T03:00:00.000Z',
      recordedAt: '2026-01-01T00:00:00.000Z',
      ingestedAt: '2026-01-01T00:00:00.000Z',
      provenance: { origin: 'user_reported', sourceRecordIds: [] },
      reviewState: { status: 'unreviewed' },
      status: 'scheduled',
      clinicLabel: 'Synthetic clinic',
    },
  ]);
  await render(<AppointmentsScreen repository={store.repository} />);
  await fireEvent.press(
    await screen.findByTestId('appointment-edit-synthetic-visit'),
  );
  await fireEvent.press(screen.getByTestId('appointment-save'));
  // The list shows the notice after its own title.
  await screen.findByText(t('appointments.updated'));
  expect(firstScrollText()).toBe(screen.getByTestId('appointments-title'));

  await fireEvent.press(screen.getByTestId('appointment-edit-synthetic-visit'));
  expect(screen.getByText(t('appointments.updated'))).toBeTruthy();
  const title = screen.getByTestId('appointment-form-title');
  expect(firstScrollText()).toBe(title);
  expectSharedPageHeading(title, t('appointments.form.editTitle'));
});
