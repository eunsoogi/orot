import { createContext, useContext } from 'react';

const always = () => true;

/** A containing chart surface can consume a touch for its own native gesture. */
export const ChartPointerPressAllowed = createContext(always);

export const useChartPointerPressAllowed = () =>
  useContext(ChartPointerPressAllowed);
