import { createContext, useContext } from 'react';

/** Only the title lane yields horizontally to an overlapping root accessory. */
export const FloatingSettingsInsetContext = createContext(0);
export const useFloatingSettingsInset = () =>
  useContext(FloatingSettingsInsetContext);
