// "Getting started" checklist on the Mine page: which of the three steps are done, which is the current one.
// Pure, so it is unit-tested; the component (components/GettingStarted.tsx) only gathers the inputs.

export type StepKey = 'connect' | 'solve' | 'mint';
export type StepState = 'done' | 'now' | 'next';

export interface OnboardingInput {
  /** a wallet is connected (an address is known) */
  connected: boolean;
  /** this device holds at least one solved lock for that address on this chain and collection */
  solved: boolean;
  /** a job for that address is being worked on (queued, finding a curve or solving) */
  solving: boolean;
  /** the address owns an NFT of the collection, or a lock on this device was minted */
  minted: boolean;
}

export interface OnboardingStep { key: StepKey; state: StepState; working: boolean }

export const ONBOARDING_HIDDEN_KEY = 'pq.onboarding.hidden';

/** Each step's state: done steps are done, the first open step is "now", the rest "next". */
export function onboardingSteps(i: OnboardingInput): OnboardingStep[] {
  const done: Record<StepKey, boolean> = {
    connect: i.connected,
    // Minting needs a solved lock, so a mint also completes the solving step (the lock may have been solved elsewhere).
    solve: i.connected && (i.solved || i.minted),
    mint: i.connected && i.minted,
  };
  const keys: StepKey[] = ['connect', 'solve', 'mint'];
  const current = keys.find((k) => !done[k]);
  return keys.map((key) => ({
    key,
    state: done[key] ? 'done' : key === current ? 'now' : 'next',
    // "Solving" is shown only on the open solve step, and only for a job that belongs to the connected address.
    working: key === 'solve' && !done.solve && i.connected && i.solving,
  }));
}

export const onboardingComplete = (steps: OnboardingStep[]) => steps.every((s) => s.state === 'done');
