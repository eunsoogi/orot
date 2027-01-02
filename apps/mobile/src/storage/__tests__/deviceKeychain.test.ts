import { mockNativeModulePerTest } from '../../../test-support/installNativeModule';
import {
  ACCESSIBLE,
  getGenericPassword,
  hasGenericPassword,
  resetGenericPassword,
  setGenericPassword,
} from '../deviceKeychain';

const install = mockNativeModulePerTest('OrotDeviceKeychain');

const scope = {
  service: 'com.orot.synthetic.credential',
  accessGroup: 'fixture-group',
};

test('passes the exact local credential identity and write protection to the native owner', async () => {
  const options = {
    ...scope,
    accessible: ACCESSIBLE.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
  };
  const saved = { service: scope.service, storage: 'keychain' };
  const credential = {
    ...saved,
    username: 'fixture-account',
    password: '한글 synthetic 🧪',
  };
  const native = {
    getGenericPassword: jest.fn(async () => credential),
    setGenericPassword: jest.fn(async () => saved),
    resetGenericPassword: jest.fn(async () => true),
    hasGenericPassword: jest.fn(async () => true),
  };
  install(native);

  const prompt = {
    ...scope,
    authenticationPrompt: { title: 'Read synthetic fixture' },
  };
  await expect(getGenericPassword(prompt)).resolves.toEqual(credential);
  expect(native.getGenericPassword).toHaveBeenCalledWith(prompt);
  expect(native.setGenericPassword).not.toHaveBeenCalled();
  expect(native.resetGenericPassword).not.toHaveBeenCalled();

  await expect(
    setGenericPassword(credential.username, credential.password, options),
  ).resolves.toEqual(saved);
  expect(native.setGenericPassword).toHaveBeenCalledWith(
    credential.username,
    credential.password,
    options,
  );
  await expect(hasGenericPassword(scope)).resolves.toBe(true);
  expect(native.hasGenericPassword).toHaveBeenCalledWith(scope);
  expect(native.getGenericPassword).toHaveBeenCalledTimes(1);

  await expect(resetGenericPassword(scope)).resolves.toBe(true);
  expect(native.resetGenericPassword).toHaveBeenCalledWith(scope);
});

test('keeps missing credentials distinct from native lock and authentication errors', async () => {
  const locked = Object.assign(new Error('Synthetic lock'), { code: '-25308' });
  const cancelled = Object.assign(new Error('Synthetic cancel'), {
    code: '-128',
  });
  const native = {
    getGenericPassword: jest
      .fn()
      .mockResolvedValueOnce(false)
      .mockRejectedValueOnce(locked)
      .mockRejectedValueOnce(cancelled),
    hasGenericPassword: jest.fn().mockResolvedValue(false),
  };
  install(native);
  await expect(getGenericPassword(scope)).resolves.toBe(false);
  await expect(getGenericPassword(scope)).rejects.toBe(locked);
  await expect(getGenericPassword(scope)).rejects.toBe(cancelled);
  await expect(hasGenericPassword(scope)).resolves.toBe(false);
});

test('a missing native owner is an error rather than proof of absence', async () => {
  install(undefined);
  await expect(getGenericPassword(scope)).rejects.toThrow('OrotDeviceKeychain');
  await expect(hasGenericPassword(scope)).rejects.toThrow('OrotDeviceKeychain');
});
