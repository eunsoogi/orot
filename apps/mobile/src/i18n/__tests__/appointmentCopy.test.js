import { t } from '..';

// The reminder copy explains what is visible on the lock screen and why delivery can fail.
test('appointment copy retains privacy and permission boundaries', () => {
  expect(t('appointments.preparation.lockScreenPrivacy')).toBe(
    '잠금 화면에는 예약 내용 없이 준비 안내만 표시해요.',
  );
  expect(t('appointments.preparation.unscheduled')).toContain(
    '시간과 알림 권한을 확인',
  );
});
