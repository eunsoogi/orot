import { useCallback, useEffect, useState } from 'react';
import type { AppointmentRepository } from '@orot/storage';
import { isCurrentAppointmentRepository } from '../storage/appointmentRepositoryOwner';

export function useMedicalAppointmentRepository(
  loadAppointments: () => Promise<AppointmentRepository>,
  focused: boolean,
) {
  const [repository, setRepository] = useState<AppointmentRepository | null>(
    null,
  );
  const [repositoryLoadError, setRepositoryLoadError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const retryRepository = useCallback(() => setAttempt(value => value + 1), []);
  const expired =
    repository !== null && !isCurrentAppointmentRepository(repository);

  useEffect(() => {
    let active = true;
    setRepository(null);
    setRepositoryLoadError(false);
    Promise.resolve()
      .then(loadAppointments)
      .then(value => {
        if (!active) return;
        if (isCurrentAppointmentRepository(value)) setRepository(value);
        else setRepositoryLoadError(true);
      })
      .catch(() => {
        if (active) setRepositoryLoadError(true);
      });
    return () => {
      active = false;
    };
  }, [loadAppointments, attempt]);

  useEffect(() => {
    if (focused && expired) retryRepository();
  }, [expired, focused, retryRepository]);

  return {
    repository: expired ? null : repository,
    repositoryLoadError,
    retryRepository,
  };
}
