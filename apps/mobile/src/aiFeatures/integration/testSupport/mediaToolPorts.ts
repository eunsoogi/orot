import type { ImageInputPort } from '@orot/model-runtime';
import * as filePorts from '../../../providers/directFilePort';
import * as photoInput from '../conversationModelPhotoInput';
import type { scriptedMediaTurn } from './mediaToolTurnFixture';
export function withPhotoToolTurns(turn: ReturnType<typeof scriptedMediaTurn>) {
  const delivery = photoInput.conversationPhotoDelivery;
  jest
    .spyOn(photoInput, 'conversationPhotoDelivery')
    .mockImplementation(selected => {
      const route = delivery(selected);
      if (route.status !== 'supported') return route;
      // A synthetic photo port that can continue without the photos.
      const port: ImageInputPort = {
        ...route.port,
        toolTurns: { start: turn.start },
      };
      return { ...route, port };
    });
}

export function withFileToolTurns(turn: ReturnType<typeof scriptedMediaTurn>) {
  const lookup = filePorts.directFilePort;
  const ports = new WeakMap<object, filePorts.DirectFilePort>();
  jest.spyOn(filePorts, 'directFilePort').mockImplementation(provider => {
    const port = lookup(provider);
    if (!port) return port;
    // One synthetic file port per provider, which can continue without the file.
    let bound = ports.get(port);
    if (!bound) {
      bound = { ...port, toolTurns: { start: turn.start } };
      ports.set(port, bound);
    }
    return bound;
  });
}
