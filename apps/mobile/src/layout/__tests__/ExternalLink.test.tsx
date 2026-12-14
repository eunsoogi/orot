import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { Linking } from 'react-native';
import { ExternalLink } from '../ExternalLink';

const url = 'https://platform.example.com/keys';
const link = <ExternalLink url={url} label="Keys" hint="Opens outside" />;

// Mock the OS handoff: these assertions do not claim Safari runtime coverage.
beforeEach(() => jest.clearAllMocks());
afterEach(() => jest.restoreAllMocks());
it('shows an external marker without changing the accessible link name or opening it', async () => {
  const open = jest.spyOn(Linking, 'openURL');
  const view = await render(link);
  expect(view.getByRole('link', { name: 'Keys' })).toHaveProp(
    'accessibilityHint',
    'Opens outside',
  );
  expect(JSON.stringify(view.toJSON())).toContain(
    '"symbolName":"arrow.up.right"',
  );
  expect(open).not.toHaveBeenCalled();
});
it('opens only the given public HTTPS destination and permits retry', async () => {
  const open = jest
    .spyOn(Linking, 'openURL')
    .mockRejectedValueOnce(new Error('private native payload'))
    .mockResolvedValueOnce(undefined);
  const view = await render(link);
  const target = view.getByRole('link', { name: 'Keys' });
  expect(target.props.accessibilityHint).toBe('Opens outside');
  await fireEvent.press(target);
  await waitFor(() => expect(view.getByRole('alert')).toBeTruthy());
  expect(view.queryByText(/private native payload/)).toBeNull();
  await fireEvent.press(target);
  await waitFor(() => expect(view.queryByRole('alert')).toBeNull());
  expect(open.mock.calls).toEqual([[url], [url]]);
});
it('refuses a non-HTTPS destination without calling the OS', async () => {
  const open = jest.spyOn(Linking, 'openURL');
  const view = await render(
    <ExternalLink url="http://example.com" label="Keys" hint="Opens outside" />,
  );
  await fireEvent.press(view.getByRole('link'));
  await waitFor(() => expect(view.getByRole('alert')).toBeTruthy());
  expect(open).not.toHaveBeenCalled();
});
it('blocks repeated activation and tolerates completion after navigation away', async () => {
  let finish!: () => void;
  const open = jest.spyOn(Linking, 'openURL').mockImplementation(
    () =>
      new Promise<void>(resolve => {
        finish = resolve;
      }),
  );
  const view = await render(link);
  await fireEvent.press(view.getByRole('link'));
  await fireEvent.press(view.getByRole('link'));
  expect(open).toHaveBeenCalledTimes(1);
  await view.unmount();
  await act(async () => finish());
  const next = await render(link);
  expect(next.getByRole('link').props.accessibilityState.disabled).toBe(false);
});
