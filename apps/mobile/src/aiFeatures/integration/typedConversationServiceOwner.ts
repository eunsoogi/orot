import type { SceneNativeLiteratureDependencies } from './sceneNativeLiteratureEntry';

const owners = new WeakMap<object, SceneNativeLiteratureDependencies>();

export function rememberTypedConversationOwner<T extends object>(
  owner: SceneNativeLiteratureDependencies,
  services: T,
): T {
  owners.set(services, owner);
  return services;
}

export function readTypedConversationOwner(services: object) {
  return owners.get(services);
}
