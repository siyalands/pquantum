import { describe, expect, it } from 'vitest';
import { onboardingComplete, onboardingSteps, type OnboardingInput } from './onboarding';

const base: OnboardingInput = { connected: false, solved: false, solving: false, minted: false };
const states = (i: Partial<OnboardingInput>) => onboardingSteps({ ...base, ...i }).map((s) => s.state);

describe('onboarding steps', () => {
  it('no wallet: connect is the current step', () => {
    expect(states({})).toEqual(['now', 'next', 'next']);
    expect(onboardingComplete(onboardingSteps(base))).toBe(false);
  });
  it('connected, nothing solved: solve is current; working only while a job runs', () => {
    expect(states({ connected: true })).toEqual(['done', 'now', 'next']);
    expect(onboardingSteps({ ...base, connected: true }).map((s) => s.working)).toEqual([false, false, false]);
    expect(onboardingSteps({ ...base, connected: true, solving: true }).map((s) => s.working)).toEqual([false, true, false]);
  });
  it('a solved lock: mint is current', () => {
    expect(states({ connected: true, solved: true })).toEqual(['done', 'done', 'now']);
    expect(onboardingSteps({ ...base, connected: true, solved: true, solving: true })[1].working).toBe(false);
  });
  it('minted (owns an NFT or minted a lock): every step is done, even with no lock on this device', () => {
    expect(states({ connected: true, minted: true })).toEqual(['done', 'done', 'done']);
    expect(onboardingComplete(onboardingSteps({ ...base, connected: true, solved: true, minted: true }))).toBe(true);
  });
  it('without a wallet nothing past the first step counts as done', () => {
    expect(states({ solved: true, minted: true, solving: true })).toEqual(['now', 'next', 'next']);
    expect(onboardingSteps({ ...base, solving: true })[1].working).toBe(false);
  });
});
