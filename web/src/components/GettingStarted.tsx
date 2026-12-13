// "Getting started" on the Mine page: three steps that follow the visitor's real state. It can be hidden (remembered
// in localStorage) and hides itself for good once every step is done. Step states come from lib/onboarding.ts.
//
// Signals: the address (wallet, or the dev-only "mine for address" field); jobs and solved locks this device holds
// for that address on this chain and collection (miner state); one balanceOf read on the collection, plus any lock
// on this device that was minted.

import { useEffect, useState } from 'react';
import { useReadContract } from 'wagmi';
import type { Address } from 'viem';
import { useDeployment } from '../state/deployment';
import { useMiner } from '../state/miner';
import { Link } from '../router';
import { ONBOARDING_HIDDEN_KEY, onboardingComplete, onboardingSteps, type StepKey } from '../lib/onboarding';

const TEXT: Record<StepKey, [string, string]> = {
  connect: ['Connect a wallet', 'The lock is made from your address. Nothing is signed to mine.'],
  solve: ['Solve a lock', 'Your browser does the work. Keep the tab open.'],
  mint: ['Mint', 'Send the answer with the mint price. The contract checks it and mints the NFT.'],
};

function readHidden(): boolean {
  try {
    return localStorage.getItem(ONBOARDING_HIDDEN_KEY) === '1';
  } catch {
    return false;
  }
}
function saveHidden() {
  try {
    localStorage.setItem(ONBOARDING_HIDDEN_KEY, '1');
  } catch {
    /* private mode: hidden for this visit only */
  }
}

export function GettingStarted({ miner }: { miner?: Address }) {
  const [hidden, setHidden] = useState(readHidden);
  const d = useDeployment();
  const m = useMiner();
  const who = miner?.toLowerCase();
  const here = (chainId: string, collection: string) => chainId === String(d.chainId) && collection.toLowerCase() === d.collection.address.toLowerCase();
  const jobs = who ? m.jobs.filter((j) => here(j.params.chainId, j.params.collection) && j.params.miner.toLowerCase() === who) : [];
  const sols = who ? m.solutions.filter((s) => here(s.chainId, s.collection) && s.miner.toLowerCase() === who) : [];
  const bal = useReadContract({
    address: d.collection.address,
    abi: d.collection.abi,
    functionName: 'balanceOf',
    args: miner ? [miner] : undefined,
    chainId: d.chainId,
    query: { enabled: !!miner && !hidden, refetchInterval: 30_000, staleTime: 15_000 },
  });
  const owns = typeof bal.data === 'bigint' && bal.data > 0n;
  const steps = onboardingSteps({
    connected: !!miner,
    solved: sols.length > 0,
    solving: jobs.some((j) => j.status === 'queued' || j.status === 'searching' || j.status === 'solving'),
    minted: owns || sols.some((s) => s.submitted || !!s.txHash),
  });
  const complete = onboardingComplete(steps);

  useEffect(() => {
    if (complete && !hidden) {
      saveHidden();
      setHidden(true);
    }
  }, [complete, hidden]);

  if (hidden || complete) return null;
  return (
    <section className="panel" aria-labelledby="gs-h" style={{ marginBottom: 24 }}>
      <div className="panel-head">
        <h2 id="gs-h" className="label">Getting started</h2>
        <button className="btn ghost small" aria-label="Hide the getting started steps" onClick={() => { saveHidden(); setHidden(true); }}>Hide</button>
      </div>
      <ol className="steps">
        {steps.map((s, i) => (
          <li key={s.key} aria-current={s.state === 'now' ? 'step' : undefined}>
            <span className={`tag${s.state === 'now' ? ' on' : ''}`}>
              {s.state === 'done' ? <span aria-hidden="true">✓</span> : null}
              {s.working ? 'solving' : s.state}
            </span>
            <span>
              <span className={s.state === 'done' ? 'muted' : undefined}>{i + 1}. {TEXT[s.key][0]}</span>
              <span className="small muted" style={{ display: 'block' }}>{TEXT[s.key][1]}</span>
            </span>
          </li>
        ))}
      </ol>
      <p className="small muted" style={{ marginTop: 16 }}>
        Later mints pay rent to earlier NFTs, and an NFT can be burned for PQ. <Link to="/docs">How it works</Link>
      </p>
    </section>
  );
}
