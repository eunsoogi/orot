import type { ImageInputPort } from '@orot/model-runtime';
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
