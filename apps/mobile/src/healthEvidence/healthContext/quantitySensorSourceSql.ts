import { healthObservationSensorIdentitySql } from '@orot/storage';

/** Keep chart aggregation and selected-source retention on one sensor identity. */
export const quantitySensorSourceSql =
  healthObservationSensorIdentitySql('r.payload_json');
