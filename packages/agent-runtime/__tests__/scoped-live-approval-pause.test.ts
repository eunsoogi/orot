import { createMultiAgentPauseController } from '../src';

test.each([false, true])(
  'a pause checks current durable eligibility before interrupting the original approval (%s)',
  async (recovery) => {
    let comeBack!: (returned: boolean) => void;
    const foreground = new Promise<boolean>((resolve) => {
      comeBack = resolve;
    });
    const owner = new AbortController();
    const pause = createMultiAgentPauseController(() => foreground);
    pause.savableWait = true;
    pause.setRecoveryCheck(async () => recovery);
    const approval = pause.approvalSignal(owner.signal);
    pause.requestPause();
    let settled = false;
    const returning = approval.returned().then(() => {
      settled = true;
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(approval.signal.aborted).toBe(recovery);
    expect(settled).toBe(recovery);
    comeBack(true);
    await returning;
    expect(approval.signal.aborted).toBe(recovery);
    owner.abort();
    expect(approval.signal.aborted).toBe(true);
    approval.dispose();
  },
);
