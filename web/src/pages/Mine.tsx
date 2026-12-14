import { useEffect, useMemo, useState } from 'react';
import { Web3 } from '../web3/Web3';
import { useConfig, useConnection, useReadContracts } from 'wagmi';
import { getPublicClient } from 'wagmi/actions';
import { encodeFunctionData, getAddress, isAddress, type Abi, type Address, type Hex } from 'viem';
import { chooseLevel, nextSerial, remainingWork, type Job, type SearchProgress, type Solution, type SolveProgress } from 'pq-miner';
import { useLive } from '../state/protocol';
import { useDeployment } from '../state/deployment';
import { ensureMiner, useMiner } from '../state/miner';
import { useTx } from '../state/tx';
import { useNow } from '../state/clock';
import * as M from '../lib/math';
import { formatBits, formatClock, formatDuration, formatEth, formatInt, formatRate, formatUtc, formatWorkLog2, shortHex, unitsAsBits, shortAddr } from '../lib/format';
import { explainError } from '../lib/errors';
import { AddressLink, Cells, Empty, Notice, Stat, TxLink, TxStatus } from '../components/ui';
import { ConnectButton } from '../components/wallet';
import { MintCountdown } from '../components/MintCountdown';
import { GettingStarted } from '../components/GettingStarted';

// Development only: `import.meta.env.DEV` is the literal `false` in production builds, so the bundler removes the
// "mine for address" field and its state entirely (checked by a test on the built files).
const DEV = import.meta.env.DEV;

export function Mine() {
  useEffect(() => ensureMiner(), []);
  return (
    <Web3>
      <MinePage />
    </Web3>
  );
}

function MinePage() {
  const { address } = useConnection();
  const [devMiner, setDevMiner] = useState('');
  const devValid = DEV && isAddress(devMiner.trim());
  const miner: Address | undefined = devValid ? getAddress(devMiner.trim()) : address;

  return (
    <div className="wrap">
      <div className="page-head">
        <span className="label">Mine</span>
        <h1 style={{ fontSize: 'var(--t-h2)', marginTop: 8 }}>Break a lock in this browser</h1>
        <p>
          Each lock is derived from the address that will send the mint, so mining needs that address first. Solving needs no signature; only the mint is a
          transaction.
        </p>
      </div>
      <MintCountdown mining />
      <GettingStarted miner={miner} />
      <LevelPanel />
      <div className="split" style={{ marginTop: 32 }}>
        <div className="stack-lg">
          <NewJobPanel miner={miner} />
          <JobsPanel miner={miner} />
          <SolutionsPanel miner={miner} />
        </div>
        <div className="stack-lg">
          <DevicePanel />
          {DEV ? (
            <div className="panel">
              <span className="label">Development only</span>
              <div className="field" style={{ marginTop: 12 }}>
                <label htmlFor="devminer">Mine for address (no wallet)</label>
                <input id="devminer" className="input mono" value={devMiner} onChange={(e) => setDevMiner(e.target.value)} placeholder="0x…" spellCheck={false} autoComplete="off" />
                <span className="hint">{devMiner && !devValid ? 'Not a valid address.' : 'Shown in `npm run dev` only. Locks are bound to this address.'}</span>
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- level, price, epoch

function LevelPanel() {
  const { data, live, error, refetch } = useLive();
  const d = useDeployment();
  if (error && !data) {
    return <Notice kind="error" title="Cannot read the collection." action={<button className="btn small" onClick={() => refetch()}>Retry</button>}>{explainError(error)}</Notice>;
  }
  const loading = !data || !live;
  const mismatch = data && live && Math.abs(live.units - data.currentLevelAtRead) > 30 && Math.abs(live.t - (data.blockTimestamp ?? live.t)) < 20;
  return (
    <section aria-labelledby="lvl-h">
      <h2 id="lvl-h" className="sr-only">Current requirements</h2>
      <div className="stats">
        <Stat
          label="Required level"
          accent
          loading={loading}
          value={live ? formatBits(live.required) : ''}
          sub={live ? <>controller {unitsAsBits(live.units)} bits · floor {formatBits(live.floor)}</> : null}
        />
        <Stat
          label="Next drop"
          loading={loading}
          value={live ? (Number.isFinite(live.nextDropIn) ? formatClock(live.nextDropIn) : 'at floor') : ''}
          sub={live ? (Number.isFinite(live.nextDropIn) ? <>to {formatBits(live.required - 1)} {live.started ? 'if nobody mints' : '(4 min after the opening)'}</> : live.floor <= live.state.startBits ? <>{formatBits(live.state.startBits)} is the lowest level there is</> : <>relief below the floor after 60 min idle</>) : null}
        />
        <Stat label="Mint price" loading={loading} value={live ? formatEth(live.price) : ''} sub={live ? <>next epoch {formatEth(live.nextEpochPrice)}</> : null} />
        <Stat label="Epoch" loading={loading} value={live ? String(live.epoch.epoch) : ''} sub={live ? <>{formatInt(live.epoch.left)} mints left in it</> : null} />
      </div>
      {live && data ? (
        <div className="panel flat" style={{ marginTop: 16 }}>
          <div className="panel-head">
            <span className="label">Epoch {live.epoch.epoch} · NFTs {formatInt(live.epoch.firstId)}–{formatInt(live.epoch.lastId)}</span>
            <span className="small muted">next epoch: floor {formatBits(live.nextFloor)}, price {formatEth(live.nextEpochPrice)}</span>
          </div>
          <Cells total={Number(live.epoch.size)} done={Number(live.epoch.mintedInEpoch)} label={`Epoch ${live.epoch.epoch}: ${live.epoch.mintedInEpoch} of ${live.epoch.size} minted`} />
          <p className="small muted" style={{ marginTop: 12 }}>
            Every mint raises the level by 0.25 bit; it falls by 0.25 bit per minute while nobody mints, down to the floor of the epoch ({formatBits(live.floor)}).
            After 60 minutes without a mint the floor itself relaxes by up to 2 bits.
            {!live.started ? <> Minting opens at {formatUtc(data.mintStart)}; until then the level stays at {formatBits(data.launchBits)}.</> : data.totalMinted === 0n ? <> Minting opened {formatDuration(live.idle)} ago; nothing has been minted yet.</> : <> Last mint {formatDuration(live.idle)} ago.</>}
            {!data.launched && live.gateLeft <= 1n && live.gateLeft > 0n ? <> The next mint is mint {formatInt(d.tradingOpensAt)}; after it anyone can open the pool on the Token page.</> : null}
          </p>
          {mismatch ? <p className="small" role="status">The local clock and the chain disagree; the contract's own value is {unitsAsBits(data.currentLevelAtRead)} bits.</p> : null}
        </div>
      ) : null}
    </section>
  );
}

// ---------------------------------------------------------------- device and engine

function DevicePanel() {
  const m = useMiner();
  const gpu = typeof navigator !== 'undefined' && 'gpu' in navigator;
  const busy = m.jobs.some((j) => j.status === 'searching' || j.status === 'solving');
  const [err, setErr] = useState('');
  return (
    <section className="panel" aria-labelledby="dev-h">
      <div className="panel-head">
        <h2 id="dev-h" style={{ fontSize: 'var(--t-h3)' }}>This device</h2>
        <span className="small muted">{m.maxThreads} threads · WebGPU {gpu ? 'available' : 'not available'}</span>
      </div>
      <div className="stack">
        <div className="field">
          <span id="eng-l" className="label">Engine</span>
          <div className="seg" role="group" aria-labelledby="eng-l">
            {(['auto', 'wasm', 'js'] as const).map((e) => (
              <button key={e} aria-pressed={m.prefs.engine === e} onClick={() => m.setPrefs({ ...m.prefs, engine: e })}>
                {e === 'auto' ? 'Auto' : e === 'wasm' ? 'WASM' : 'JS'}
              </button>
            ))}
          </div>
          <span className="hint">
            Auto uses WebAssembly workers on every thread, and adds the GPU (WebGPU) from 62 bits after a cross-check. JS is a slow reference engine.
            Changing it pauses and resumes running jobs.
          </span>
        </div>
        <div className="field">
          <label htmlFor="threads">Threads: {m.prefs.threads} of {m.maxThreads}</label>
          <input id="threads" type="range" min={1} max={m.maxThreads} value={m.prefs.threads} onChange={(e) => m.setPrefs({ ...m.prefs, threads: Number(e.target.value) })} style={{ accentColor: 'var(--paper)' }} />
        </div>
        <div>
          <span className="label">Measured speed (WASM)</span>
          {m.benchmark ? (
            <dl className="kv" style={{ marginTop: 8 }}>
              <dt>40–64 bits</dt><dd>{formatRate(m.benchmark.rates[2])}</dd>
              <dt>65–96 bits</dt><dd>{formatRate(m.benchmark.rates[3])}</dd>
              <dt>97–128 bits</dt><dd>{formatRate(m.benchmark.rates[4])}</dd>
            </dl>
          ) : (
            <p className="small muted" style={{ marginTop: 8 }}>Not measured yet. Time estimates need a short local benchmark (about 8 s, nothing leaves this device).</p>
          )}
          {m.benchmark ? <p className="small muted" style={{ marginTop: 8 }}>{m.benchmark.threads} threads, {new Date(m.benchmark.at).toLocaleString()}.</p> : null}
          <div className="row" style={{ marginTop: 12 }}>
            <button
              className="btn ghost small"
              disabled={m.benchmarking || busy}
              onClick={() => { setErr(''); m.runBenchmark().catch((e) => setErr(String(e?.message ?? e))); }}
            >
              {m.benchmarking ? 'Measuring…' : m.benchmark ? 'Measure again' : 'Measure this device'}
            </button>
            {busy ? <span className="small muted">Pause mining to measure.</span> : null}
          </div>
          {err ? <p className="small" role="alert">{err}</p> : null}
        </div>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------- new job

function NewJobPanel({ miner }: { miner?: Address }) {
  const d = useDeployment();
  const { data, live } = useLive();
  const m = useMiner();
  const config = useConfig();
  const [choice, setChoice] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  // While the level is above the floor it is falling (1 bit per 4 minutes without a mint; it starts at LAUNCH_BITS at
  // the opening). Smaller locks, down to the floor, are then worth mining: they are minted when the level reaches them.
  const falling = !!live && live.required > live.floor;
  // A recent mint means the level is being pushed up (0.25 bit per mint) rather than falling: a lock below the level
  // now could wait for a long time. Then the suggestion is the level now plus headroom, not a smaller lock.
  const active = !!live && live.started && M.mintingBusy(live.state, live.t);
  const sinceMint = live ? Math.max(0, live.t - live.state.lastMintTime) : 0;
  const headroom = live ? Math.min(live.required + M.BUSY_HEADROOM_BITS, M.MAX_BITS) : null;
  const required = live?.required, floor = live?.floor, nextFloor = live?.nextFloor;
  const options = useMemo(() => {
    if (required == null || floor == null || nextFloor == null) return [];
    const out = M.levelOptions(required, floor);
    if (!out.includes(nextFloor) && nextFloor <= M.MAX_BITS) out.push(nextFloor);
    return out.sort((a, b) => a - b);
  }, [required, floor, nextFloor]);
  /** Seconds until a lock of `b` bits is accepted if nobody mints first (0 = now; before the opening it includes the wait for it). */
  const waitFor = (b: number) => (live ? Math.max(0, M.acceptedAt(b, live.state, live.epoch.epoch, live.t) - live.t, live.started ? 0 : live.opensIn) : 0);

  const suggestion = useMemo(() => {
    if (!live || !data) return null;
    const rate = m.rateFor(live.required);
    if (active && headroom != null) {
      return { level: headroom, reason: 'minting is busy and the level is not falling; one bit above the level now leaves room for mints that arrive while this lock is solved' };
    }
    if (falling) {
      // Not the required level (at the opening that is LAUNCH_BITS): the lock that is ready soonest.
      // Every whole level between the floor and the level now is a candidate, not only the rows of the table.
      const below: number[] = [];
      for (let b = live.floor; b <= live.required; b++) below.push(b);
      const known = m.rateFor(live.floor);
      const level = M.soonestLevel(below, waitFor, known ? (b) => (M.P90_FACTOR * M.expectedOps(b)) / (m.rateFor(b) ?? known) : null);
      if (level != null && level < live.required) {
        return { level, reason: known ? 'the level is falling; this lock should be solved by the time the level reaches it' : 'the level is falling towards the floor; measure this device for a better suggestion' };
      }
    }
    return chooseLevel({
      requiredBits: live.required,
      epoch: live.epoch.epoch,
      startBits: data.startBits,
      expectedSeconds: rate ? (b: number) => M.expectedOps(b) / (m.rateFor(b) ?? rate) : undefined,
      epochEndsInSeconds: Number(live.epoch.left) * 60,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live, data, m, falling, options, active, headroom]);

  // A choice made earlier that the falling level has since passed is dropped, back to the suggestion.
  const ceiling = active ? headroom : required;
  const validChoice = choice != null && !(falling && ceiling != null && choice > ceiling) ? choice : null;
  const level = validChoice ?? suggestion?.level ?? live?.required ?? null;
  // The table shows the stepped options plus the suggested level, so the suggestion is always a row.
  const rows = useMemo(() => {
    const out = new Set(options);
    if (suggestion) out.add(suggestion.level);
    // While the level falls, sizes above it are pointless (harder, and no sooner): they are not offered.
    if (required != null) out.add(required);
    return [...out].filter((b) => !falling || ceiling == null || b <= ceiling).sort((a, b) => a - b);
  }, [options, suggestion, falling, required, ceiling]);
  // While the level falls, a lock that takes longer to solve than the level takes to reach the floor is pointless:
  // the smallest lock is accepted sooner than the big one is solved.
  const floorWait = live && falling ? waitFor(live.floor) : null;
  const chosenRate = level != null ? m.rateFor(level) : null;
  const chosenSeconds = level != null && chosenRate ? M.expectedOps(level) / chosenRate : null;
  const tooSlow = !active && floorWait != null && chosenSeconds != null && level != null && level > live!.floor && chosenSeconds > floorWait;
  const belowNow = active && level != null && required != null && level < required;

  const start = async () => {
    if (!miner || level == null) return;
    setBusy(true);
    setErr('');
    try {
      const client = m.client;
      if (!client) throw new Error('The miner is not ready yet.');
      const pc = getPublicClient(config, { chainId: d.chainId });
      if (!pc) throw new Error('No RPC client.');
      const taken = client.takenSerials({ chainId: d.chainId, collection: d.collection.address, miner });
      const serial = await nextSerial(
        (s: bigint) => pc.readContract({ address: d.collection.address, abi: d.collection.abi, functionName: 'serialUsed', args: [miner, s] }),
        taken,
      );
      await client.addJob({ chainId: d.chainId, collection: d.collection.address, miner, level, serial });
      m.refresh();
    } catch (e) {
      setErr(explainError(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="panel" aria-labelledby="new-h">
      <div className="panel-head">
        <h2 id="new-h" style={{ fontSize: 'var(--t-h3)' }}>New lock</h2>
        {miner ? <span className="small muted">for <AddressLink address={miner} /></span> : null}
      </div>
      {!miner ? (
        <Empty title="Connect a wallet to mine" action={<ConnectButton />}>
          The lock is derived from the address that will send the mint transaction. Connect the wallet you will mint from.
        </Empty>
      ) : !live ? (
        <p className="small muted">Reading the required level…</p>
      ) : (
        <div className="stack">
          <div>
            <span className="label">Level now</span>
            <p style={{ fontSize: 'var(--t-h3)', margin: '8px 0 4px' }}><b>{formatBits(live.required)}</b></p>
            <p className="small muted">
              {!live.started
                ? 'Minting has not opened yet.'
                : active
                  ? `Minting is busy: the last mint was ${formatClock(sinceMint)} ago. Every mint raises the level by 0.25 bit, so it is not falling now.`
                  : falling
                    ? `Quiet: no mint for ${formatClock(sinceMint)}. The level falls by 1 bit every 4 minutes while nobody mints, down to ${formatBits(live.floor)}.`
                    : 'The level is at its floor for this epoch. Every mint raises it by 0.25 bit.'}
            </p>
          </div>
          {level != null ? (
            <div>
              <span className="label">{validChoice == null ? 'Recommended lock' : 'Chosen lock'}</span>
              <p style={{ fontSize: 'var(--t-h3)', margin: '8px 0 4px' }}><b>{formatBits(level)}</b></p>
              <p className="small">
                {chosenSeconds != null ? <>Solved in about {formatDuration(chosenSeconds)} on this device. </> : <>Measure this device (panel on the right) for a time estimate. </>}
                {(() => {
                  const wait = waitFor(level);
                  if (!Number.isFinite(wait)) return <>Not accepted in this epoch.</>;
                  if (wait <= 0) return active ? <>It can be minted as soon as it is solved, unless mints push the level above {formatBits(level)} before then.</> : <>It can be minted as soon as it is solved.</>;
                  if (active) return <>It is below the level now: it can be minted only after minting slows down and the level falls to this size, in {formatClock(wait)} at the earliest.</>;
                  const ready = Math.max(wait, chosenSeconds ?? 0);
                  return <>It can be minted in about {formatClock(ready)}, at {formatUtc(live.t + ready)}{falling ? ', when the falling level reaches this size' : ''}{falling && validChoice == null && chosenSeconds != null ? '. No other size gets this device a mint sooner' : ''}.</>;
                })()}
              </p>
              {active && validChoice == null && level > live.required ? (
                <p className="small muted">
                  One bit above the level now, as room for the mints that arrive while this device solves it. If the level still passes it, the solved lock
                  is kept on this device and can be minted when the level comes back down. In no hurry? A smaller lock under Other sizes is solved much
                  faster and can be minted once minting goes quiet and the level falls to it.
                </p>
              ) : !active && falling && level < live.required ? (
                <p className="small muted">
                  You do not need to solve the level shown now: solve this smaller lock, keep the page, and mint when the falling level reaches it. If
                  others start minting, the level stops falling and the wait gets longer.
                </p>
              ) : null}
            </div>
          ) : null}
          <details>
            <summary className="small" style={{ cursor: 'pointer' }}>Other sizes</summary>
          <fieldset style={{ border: 0, padding: 0, margin: '12px 0 0' }}>
            <legend className="label" style={{ marginBottom: 8 }}>Level</legend>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr><th scope="col">Bits</th><th scope="col">Work</th><th scope="col">Expected</th><th scope="col">9 in 10 within</th><th scope="col">Accepted</th></tr>
                </thead>
                <tbody>
                  {rows.map((b) => {
                    const rate = m.rateFor(b);
                    const exp = rate ? M.expectedOps(b) / rate : null;
                    const accepted = M.levelAccepted(b, live.units);
                    const wait = waitFor(b);
                    return (
                      <tr key={b} aria-selected={b === level}>
                        <td>
                          <label className="check" style={{ alignItems: 'center' }}>
                            <input type="radio" name="level" value={b} aria-label={`${b} bits`} checked={b === level} onChange={() => setChoice(b)} />
                            <span>
                              {formatBits(b)}
                              {b === live.required ? <span className="muted">{active ? ' · level now' : falling ? ' · level now, falling' : ' · required'}</span> : null}
                              {suggestion && b === suggestion.level && b !== live.required ? <span className="muted"> · suggested</span> : null}
                              {b === live.nextFloor && b > live.required + 6 ? <span className="muted"> · next floor</span> : null}
                              {!accepted ? <span className="muted"> · not yet</span> : null}
                            </span>
                          </label>
                        </td>
                        <td className="muted">{formatWorkLog2(M.expectedOps(b))}</td>
                        <td>{exp != null ? formatDuration(exp) : '–'}</td>
                        <td className="muted">{exp != null ? formatDuration(exp * M.P90_FACTOR) : '–'}</td>
                        <td className="muted">{accepted && live.started ? 'now' : Number.isFinite(wait) ? `in ${formatClock(wait)}` : 'not in this epoch'}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </fieldset>
          <p className="small muted">
            A lock is accepted whenever the level is at or below its size, now or later; a larger lock than required is accepted too.
            {falling ? ' "Accepted" is when the falling level reaches that size if nobody mints first; every mint by someone else raises the level by 0.25 bit and moves it later.' : ''}
            {!live.started ? ' Minting has not opened yet: you can mine now and mint after the opening.' : ''} Times are estimates from
            this device's speed: rho has no fixed finish, so a lock can take several times the expected time.
            {!m.benchmark ? ' Measure this device for estimates.' : ''}
          </p>
          </details>
          <div className="row">
            <button className="btn mobile-block" onClick={start} disabled={busy || !m.ready || level == null}>
              {busy ? 'Adding…' : `Mine a ${level}-bit lock`}
            </button>
            {!m.ready ? <span className="small muted">{m.initError ? `Miner failed to start: ${m.initError}` : 'Starting the miner…'}</span> : null}
          </div>
          {belowNow ? (
            <p className="status-line" role="status">
              A {level}-bit lock is below the level now ({formatBits(live.required)}) and minting is busy. It will show "waiting for level" after it is
              solved, until the level falls to {formatBits(level!)}. To mint without waiting, choose {formatBits(live.required)} or more.
            </p>
          ) : null}
          {tooSlow && chosenSeconds != null && floorWait != null ? (
            <p className="status-line" role="status">
              A {level}-bit lock is expected to take {formatDuration(chosenSeconds)} on this device, but the level reaches the floor of{' '}
              {formatBits(live.floor)} in {formatClock(floorWait)}. A smaller lock gets you a mint sooner{suggestion && suggestion.level !== level ? <>: the suggested one is {formatBits(suggestion.level)}</> : null}.
              A larger lock earns nothing extra; its size is only shown on the NFT.
            </p>
          ) : null}
          {err ? <p className="status-line" role="alert">{err}</p> : null}
        </div>
      )}
    </section>
  );
}

// ---------------------------------------------------------------- jobs

const STATUS_LABEL: Record<string, string> = { queued: 'queued', searching: 'finding curve', solving: 'solving', paused: 'paused', solved: 'solved', error: 'error' };

function JobsPanel({ miner }: { miner?: Address }) {
  const d = useDeployment();
  const m = useMiner();
  const jobs = m.jobs.filter((j) => j.params.chainId === String(d.chainId) && j.params.collection === d.collection.address.toLowerCase() && j.status !== 'solved');
  const other = jobs.filter((j) => miner && j.params.miner !== miner.toLowerCase()).length;
  return (
    <section aria-labelledby="jobs-h">
      <div className="section-head" style={{ marginBottom: 12 }}>
        <h2 id="jobs-h" style={{ fontSize: 'var(--t-h3)' }}>Jobs</h2>
        <span className="small muted">{jobs.length ? `${jobs.length} on this device` : ''}</span>
      </div>
      {jobs.length === 0 ? (
        <Empty title="No jobs">Start a lock above. Jobs run one at a time, keep running while you browse this site, and resume after a reload.</Empty>
      ) : (
        <div className="stack">
          {jobs.map((j) => <JobRow key={j.id} job={j} />)}
          {other ? <p className="small muted">{other} job(s) belong to another address.</p> : null}
        </div>
      )}
    </section>
  );
}

function JobRow({ job }: { job: Job }) {
  const m = useMiner();
  const p = m.progress[job.id];
  const eng = m.engines[job.id];
  const err = job.error ?? m.errors[job.id];
  const [pending, setPending] = useState(false);
  const act = (f: () => Promise<unknown>) => async () => {
    setPending(true);
    try { await f(); } finally { setPending(false); m.refresh(); }
  };
  const solve = p && p.phase === 'solve' && job.status === 'solving' ? (p as SolveProgress) : null;
  const search = p && p.phase === 'search' && job.status === 'searching' ? (p as SearchProgress) : null;
  const expected = M.expectedOps(job.params.level);
  const savedOps = job.rho?.ops ?? 0;
  const rem = !solve && savedOps ? remainingWork(savedOps, expected) : null;
  const rate = m.rateFor(job.params.level);
  return (
    <article className="panel" aria-label={`Job: ${job.params.level}-bit lock, serial ${job.params.serial}`}>
      <div className="panel-head">
        <span>
          <b>{formatBits(job.params.level)}</b> <span className="muted small">serial {job.params.serial} · {shortAddr(job.params.miner)}</span>
        </span>
        <span className={`tag${job.status === 'solving' || job.status === 'searching' ? ' on' : ''}`}>
          {job.status === 'solving' || job.status === 'searching' ? <span className="dot" aria-hidden="true" /> : null}
          {STATUS_LABEL[job.status]}
        </span>
      </div>
      {solve ? (
        <dl className="kv small">
          <dt>Speed</dt><dd>{formatRate(solve.rate)} · {solve.engine.toUpperCase()}</dd>
          <dt>Work done</dt><dd>{formatWorkLog2(solve.ops)} of about {formatWorkLog2(solve.expected)} expected ({Math.round(solve.fraction * 100)} %)</dd>
          <dt>Expected remaining</dt><dd>{formatDuration(solve.etaSeconds)} <span className="muted">(9 in 10 within {formatDuration(solve.etaP90Seconds)})</span></dd>
        </dl>
      ) : search ? (
        <dl className="kv small">
          <dt>Curve search</dt><dd>counter {search.counter}, {search.tried} tried (about {Math.round(search.expectedTried ?? 0)} expected)</dd>
          <dt>Next</dt><dd>solve k·G = P on the prime-order curve</dd>
        </dl>
      ) : (
        <p className="small muted">
          {job.status === 'queued' ? 'Waiting for the job ahead of it.' : null}
          {job.status === 'paused' ? 'Paused; progress is saved on this device.' : null}
          {job.status === 'error' ? `Stopped: ${err ?? 'unknown error'}.` : null}{' '}
          {rem && rate ? <>Saved work {formatWorkLog2(savedOps)}; expected remaining about {formatDuration(rem.mean / rate)}.</> : null}
        </p>
      )}
      {eng?.reason || eng?.fallback ? <p className="small muted" style={{ marginTop: 8 }}>Engine: {eng.engine.toUpperCase()}{eng.reason ? ` (${eng.reason})` : ''}</p> : null}
      <div className="row" style={{ marginTop: 12 }}>
        {job.status === 'queued' || job.status === 'searching' || job.status === 'solving' ? (
          <button className="btn ghost small" disabled={pending} onClick={act(() => m.client!.pause(job.id))}>Pause</button>
        ) : null}
        {job.status === 'paused' || job.status === 'error' ? (
          <button className="btn small" disabled={pending} onClick={act(() => m.client!.resume(job.id))}>Resume</button>
        ) : null}
        <button
          className="btn ghost small"
          disabled={pending}
          onClick={act(async () => { if (confirm('Remove this job and its saved progress? A finished solution is kept.')) await m.client!.remove(job.id); })}
        >
          Remove
        </button>
      </div>
    </article>
  );
}

// ---------------------------------------------------------------- solutions

function SolutionsPanel(_: { miner?: Address }) {
  const d = useDeployment();
  const m = useMiner();
  const { live } = useLive();
  const sols = m.solutions
    .filter((s) => s.chainId === String(d.chainId) && s.collection.toLowerCase() === d.collection.address.toLowerCase())
    .sort((a, b) => b.createdAt - a.createdAt);
  const used = useReadContracts({
    allowFailure: true,
    contracts: sols.map((s) => ({ address: d.collection.address, abi: d.collection.abi, chainId: d.chainId, functionName: 'serialUsed' as const, args: [s.miner as Address, BigInt(s.serial)] as const })),
    query: { enabled: sols.length > 0, refetchInterval: 12_000 },
  });
  return (
    <section aria-labelledby="sol-h">
      <div className="section-head" style={{ marginBottom: 12 }}>
        <h2 id="sol-h" style={{ fontSize: 'var(--t-h3)' }}>Solved locks</h2>
        <span className="small muted">{sols.length ? `${sols.length} on this device` : ''}</span>
      </div>
      {sols.length === 0 ? (
        <Empty title="No solved locks yet">A solved lock appears here with its mint button. Solutions are stored in this browser and never expire.</Empty>
      ) : (
        <div className="stack">
          {sols.map((s, i) => (
            <SolutionRow key={s.id} s={s} units={live?.units} serialUsed={used.data?.[i]?.status === 'success' ? (used.data[i].result as boolean) : undefined} />
          ))}
        </div>
      )}
    </section>
  );
}

function SolutionRow({ s, units, serialUsed }: { s: Solution; units?: number; serialUsed?: boolean }) {
  const d = useDeployment();
  const m = useMiner();
  const { data, live } = useLive();
  const now = useNow();
  const { address } = useConnection();
  const tx = useTx();
  const config = useConfig();
  const [show, setShow] = useState(false);
  const bound = s.miner.toLowerCase();
  const isMine = !!address && address.toLowerCase() === bound;
  const status: 'used' | 'ready' | 'wait' | 'unknown' = serialUsed ? 'used' : units == null ? 'unknown' : M.levelAccepted(s.level, units) ? 'ready' : 'wait';
  // Before MINT_START the contract rejects every mint (NotStarted), whatever the lock: no button, a countdown instead.
  const notOpen = !!live && !live.started;
  const waitUntil = status === 'wait' && live ? M.acceptedAt(s.level, live.state, live.epoch.epoch, live.t) : null;
  const minted = s.submitted || (serialUsed && !!s.txHash);

  const mint = async () => {
    if (!address || notOpen) return;
    const args = [s.level, BigInt(s.serial), BigInt(s.counter), BigInt(s.n), BigInt(s.k)] as const;
    // The calldata the miner produced must be exactly the ABI encoding of these arguments.
    const encoded = encodeFunctionData({ abi: d.collection.abi, functionName: 'mint', args });
    if (encoded.toLowerCase() !== s.calldata.toLowerCase()) {
      alert('The stored calldata does not match its fields. Not sending.');
      return;
    }
    let price = 0n;
    const r = await tx.run({
      chainId: d.chainId,
      address: d.collection.address,
      abi: d.collection.abi as Abi,
      functionName: 'mint',
      args,
      asNextBlock: true,
      get value() { return price; },
      preflight: async () => {
        if (address.toLowerCase() !== bound) throw new Error(`This lock is bound to ${shortAddr(s.miner)}. Switch to that account in your wallet.`);
        const pc = getPublicClient(config, { chainId: d.chainId })!;
        // Chain time, read now: a mint in a block before MINT_START reverts NotStarted, so it is never handed to the wallet.
        const [head, start] = await Promise.all([pc.getBlock({ blockTag: 'latest' }), pc.readContract({ address: d.collection.address, abi: d.collection.abi, functionName: 'MINT_START' })]);
        if (!M.mintOpenOnChain(Number(head.timestamp), Number(start))) throw new Error(`Minting has not opened on chain yet: it opens at ${formatUtc(Number(start), true)} and the newest block is from ${formatUtc(Number(head.timestamp), true)}. Nothing was sent and your lock is kept; try again in a few seconds.`);
        const [lvl, p, used, tm] = await pc.multicall({
          allowFailure: false,
          contracts: [
            { address: d.collection.address, abi: d.collection.abi, functionName: 'currentLevel' },
            { address: d.collection.address, abi: d.collection.abi, functionName: 'mintPrice' },
            { address: d.collection.address, abi: d.collection.abi, functionName: 'serialUsed', args: [address, BigInt(s.serial)] },
            { address: d.collection.address, abi: d.collection.abi, functionName: 'totalMinted' },
          ],
        });
        if (used) throw new Error('This lock was already minted from this address.');
        if (!M.levelAccepted(s.level, Number(lvl))) throw new Error(`The required level is ${unitsAsBits(Number(lvl))} bits right now, above this ${s.level}-bit lock. It is kept and becomes valid as the level falls.`);
        price = p;
        return { totalMinted: tm };
      },
      gasPolicy: (estimate) => {
        const gas = M.mintGasLimit(estimate);
        return { gas, note: `Price ${formatEth(price)}. Gas limit ${formatInt(gas)} (node estimate ${formatInt(estimate)} + 50 %; unused gas is refunded).` };
      },
    });
    if (r.ok && r.hash) await m.client?.markSubmitted(s.id, { txHash: r.hash });
    m.refresh();
  };

  return (
    <article className="panel" aria-label={`Solved ${s.level}-bit lock, serial ${s.serial}`}>
      <div className="panel-head">
        <span>
          <b>{formatBits(s.level)}</b> <span className="muted small">serial {s.serial} · bound to {shortAddr(s.miner)}</span>
        </span>
        <span className={`tag${status === 'ready' && !minted ? ' on' : ''}`}>
          {minted ? 'minted' : status === 'used' ? 'serial used' : notOpen ? 'waiting for the opening' : status === 'ready' ? 'ready to mint' : status === 'wait' ? 'waiting for level' : 'checking'}
        </span>
      </div>
      <p className="small muted">
        Solved in {formatDuration(s.elapsedMs / 1000)} with {formatWorkLog2(s.ops)} curve operations. k = <span className="mono">{shortHex(s.k)}</span>
        {status === 'wait' && waitUntil != null ? (
          Number.isFinite(waitUntil) ? <> · the level is {live ? formatBits(live.required) : 'higher'} now, above this lock. It is accepted in about {formatClock(waitUntil - (live?.t ?? now))} if nobody mints first; every mint by someone else raises the level by 0.25 bit and moves that later. The solution is saved on this device.</> : <> · below what this epoch accepts; it will not become valid unless the rules allow lower levels.</>
        ) : null}
      </p>
      {s.txHash ? <p className="small" style={{ marginTop: 8 }}>Mint transaction: <TxLink hash={s.txHash} /></p> : null}
      {!minted && status !== 'used' ? (
        <div className="stack" style={{ marginTop: 12 }}>
          {!address ? (
            <div className="row"><ConnectButton compact /><span className="small muted">Connect {shortAddr(s.miner)} to mint.</span></div>
          ) : !isMine ? (
            <p className="small">This lock is bound to <AddressLink address={s.miner} />. Only that account can mint it; switch accounts in your wallet.</p>
          ) : (
            <div className="row">
              <button className="btn" onClick={mint} disabled={tx.busy || status !== 'ready' || !data || notOpen}>
                {tx.busy ? (tx.state.phase === 'checking' ? 'Checking…' : tx.state.phase === 'wallet' ? 'Confirm in wallet…' : 'Minting…') : notOpen ? `Minting opens in ${formatClock(live!.opensIn)}` : `Mint for ${live ? formatEth(live.price) : '…'}`}
              </button>
              {notOpen ? <span className="small muted">This lock is kept. The button unlocks by itself at the opening{status === 'wait' ? ', once the level has fallen to its size' : ''}.</span> : null}
            </div>
          )}
          <TxStatus state={tx.state} success={<>Minted. It appears in the collection within a block.</>} />
        </div>
      ) : null}
      {status === 'used' && !s.txHash ? <p className="small muted" style={{ marginTop: 8 }}>This serial was used on chain (minted from another device or tab).</p> : null}
      <div className="row" style={{ marginTop: 12 }}>
        <button className="btn ghost small" aria-expanded={show} onClick={() => setShow((x) => !x)}>{show ? 'Hide' : 'Show'} details</button>
        {minted || status === 'used' ? (
          <button className="btn ghost small" onClick={async () => { if (confirm('Remove this solved lock from this device?')) { await m.client?.removeSolution(s.id); m.refresh(); } }}>Remove</button>
        ) : null}
      </div>
      {show ? (
        <dl className="kv small" style={{ marginTop: 12 }}>
          <dt>Counter</dt><dd>{s.counter}</dd>
          <dt>Order n</dt><dd className="mono break">{s.n}</dd>
          <dt>k</dt><dd className="mono break">{s.k}</dd>
          <dt>Root</dt><dd className="mono break">{s.root}</dd>
          <dt>Commit</dt><dd className="mono break">{s.commit}</dd>
          <dt>Calldata</dt><dd className="mono break">{s.calldata as Hex}</dd>
        </dl>
      ) : null}
    </article>
  );
}
