import { createContext } from 'react';

/** Changes when the grid moves a card. Moving a parent does not send a layout
 * event to the photo inside it, so its viewport check depends on this value. */
export const DietMealCardPlacementContext = createContext('flow');
