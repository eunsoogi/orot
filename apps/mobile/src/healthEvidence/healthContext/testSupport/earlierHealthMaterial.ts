import * as meaning from '../materialMeaning';
import * as projection from '../projection';

const earlierQuantityMeaning = {
  ...meaning.quantityMeaning,
  recordedDays: 'Calendar days with observations, not the number of samples.',
};

/** Builds measurements as app versions before the named record days did, until
 * the returned function is called. */
export function writeEarlierHealthMaterial() {
  const project = projection.projectHealthContext;
  const spies = [
    jest
      .spyOn(meaning, 'healthMaterialMeaning')
      .mockReturnValue(earlierQuantityMeaning),
    jest
      .spyOn(projection, 'projectHealthContext')
      .mockImplementation((...args) => {
        const current = project(...args);
        return {
          ...current,
          quantities: current.quantities.map(series => {
            const earlier = { ...series };
            Reflect.deleteProperty(earlier, 'recordCoverage');
            Reflect.deleteProperty(earlier, 'meanCovers');
            return earlier;
          }),
        };
      }),
  ];
  return () => spies.forEach(spy => spy.mockRestore());
}
