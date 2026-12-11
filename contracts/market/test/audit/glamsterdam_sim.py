#!/usr/bin/env python3
"""Audit PoC (docs/AUDIT_MARKET.txt, finding M-1 and the gas-repricing answer).

Read-only. Runs eth_simulateV1 / eth_estimateGas against a public Sepolia endpoint, i.e. under the gas rules
that are live there since Glamsterdam (EIP-8037 / EIP-8038, activated 2026-10-06), on the project's own
Sepolia deployment (contracts/integration/deployments/11155111.json). Nothing is sent or signed.

State overrides used (simulation only):
  - the collection's code is replaced by 9 bytes that answer 1016 to every call (totalMinted() at the gate);
  - the hook's slot 0 is set to the SPEC's numbers at the gate (reserve 1.536606 ETH, project 0.512202 ETH)
    and its balance to 2 ETH;
  - for the swap part, the test router of contracts/market (artifact, immutable patched) is placed at a
    throw-away address.

Usage:  python3 glamsterdam_sim.py            (needs `cast` on PATH; SEPOLIA_RPC_URL overrides the endpoint)
"""
import json, os, subprocess, urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
R = os.environ.get("SEPOLIA_RPC_URL", "https://ethereum-sepolia-rpc.publicnode.com")
M = json.load(open(os.path.join(HERE, "../../../integration/deployments/11155111.json")))["addresses"]
H, C, T, PM, W = M["hook"], M["collection"], M["token"], M["poolManager"], M["weth"]
D = "0x000000000000000000000000000000000000dEaD"
ROUTER = "0x00000000000000000000000000000000000a11ce"


def sh(*a):
    return subprocess.check_output(a).decode().strip()


def rpc(method, params):
    body = json.dumps({"jsonrpc": "2.0", "id": 1, "method": method, "params": params}).encode()
    req = urllib.request.Request(R, data=body, headers={"content-type": "application/json", "user-agent": "curl/8"})
    r = json.load(urllib.request.urlopen(req, timeout=60))
    if "error" in r:
        raise SystemExit(f"{method}: {r['error']}")
    return r["result"]


def sim(calls, ov):
    return rpc("eth_simulateV1", [{"blockStateCalls": [{"stateOverrides": ov, "calls": calls}], "validation": False}, "latest"])[0]["calls"]


slot0 = "0x%064x" % ((512202 * 10**12 << 128) | (1536606 * 10**12))
OV = {
    C: {"code": "0x6103f85f5260205ff3", "balance": hex(2 * 10**18)},  # PUSH2 1016, PUSH0, MSTORE, PUSH1 32, PUSH0, RETURN
    H: {"balance": hex(2 * 10**18), "stateDiff": {"0x" + "00" * 32: slot0}},
    D: {"balance": hex(10**20)},
}
OPEN = sh("cast", "sig", "openPool()")
LAUNCHED = sh("cast", "sig-event", "Launched(uint128,uint256,uint256)")
BOUGHT = sh("cast", "sig-event", "BoughtAndBurned(uint256,uint256,uint256)")

cfg = rpc("eth_config", [])
print("Sepolia fork in force since", cfg["current"]["activationTime"], "| next scheduled:", cfg["next"])

print("\n1. openPool() called directly, at the gate")
est = rpc("eth_estimateGas", [{"from": D, "to": H, "data": OPEN}, "latest", OV])
c = sim([{"from": D, "to": H, "data": OPEN, "gas": hex(3_000_000)}], OV)[0]
print("   gasUsed", int(c["gasUsed"], 16), "| eth_estimateGas", int(est, 16), "| local pre-Glamsterdam measurement: 391-393k")


def push(gas):
    c = sim([{"from": C, "to": H, "value": hex(10**14), "gas": hex(gas)}], OV)[0]
    opened = any(l["topics"][0] == LAUNCHED for l in c.get("logs", []))
    return c["status"] == "0x1", opened, int(c["gasUsed"], 16)


print("\n2. the collection's push (lazy opening inside receive(), OPEN_GAS_FLOOR = 500 000)")
base = push(300_000)[2]
worst = (0, 0)
for g in list(range(300_000, 2_000_001, 50_000)):
    ok, opened, used = push(g)
    if not opened and used > worst[1]:
        worst = (g, used)
    print(f"   tx gas limit {g:>9}: push ok={ok} pool opened={opened} gasUsed={used}")
lo, hi = 1_500_000, 2_000_000
while hi - lo > 1000:
    mid = (lo + hi) // 2
    if push(mid)[1]:
        hi = mid
    else:
        lo = mid
print(f"   lowest tx gas limit that opens the pool: ~{hi} (21 000 of it intrinsic)")
print(f"   worst failed attempt: limit {worst[0]} burns {worst[1] - base} gas more than a push without attempt ({base})")

print("\n3. other hook paths under the new rules")
slot = sh("cast", "index", "address", H, "3")  # WETH9 balanceOf
ov = dict(OV)
ov[W] = {"stateDiff": {slot: "0x%064x" % 10**17}}
cs = sim(
    [
        {"from": D, "to": H, "data": sh("cast", "sig", "unwrapRoyalties()"), "gas": hex(1_000_000)},
        {"from": D, "to": H, "data": OPEN, "gas": hex(3_000_000)},
        {"from": D, "to": H, "value": hex(10**17), "gas": hex(300_000)},
        {"from": D, "to": H, "data": sh("cast", "sig", "buyback()"), "gas": hex(3_000_000)},
        {"from": D, "to": H, "data": sh("cast", "sig", "withdrawProject()"), "gas": hex(3_000_000)},
    ],
    ov,
)
for name, c in zip(["unwrapRoyalties (WETH 2300-gas stipend)", "openPool", "gift 0.1 ETH", "buyback (first)", "withdrawProject"], cs):
    print(f"   {name:<42} status {c['status']} gasUsed {int(c['gasUsed'], 16)}")

print("\n4. a buy through a router carrying the in-swap buyback (first swap after the opening)")
art = json.load(open(os.path.join(HERE, "../../out/TestRouter.sol/TestRouter.json")))
code = bytearray.fromhex(art["deployedBytecode"]["object"][2:])
for refs in art["deployedBytecode"]["immutableReferences"].values():
    for r in refs:
        code[r["start"] : r["start"] + r["length"]] = bytes.fromhex(PM[2:].rjust(64, "0"))
ov = dict(OV)
ov[ROUTER] = {"code": "0x" + code.hex()}
data = sh(
    "cast", "calldata", "swap((address,address,uint24,int24,address),(bool,int256,uint160),bytes)",
    f"(0x0000000000000000000000000000000000000000,{T},0,60,{H})", "(true,-1000000000000000,4295128740)", "0x",
)
for g in [300_000, 500_000, 650_000, 675_000, 700_000, 1_000_000]:
    cs = sim(
        [
            {"from": D, "to": H, "data": OPEN, "gas": hex(3_000_000)},
            {"from": D, "to": H, "value": hex(10**18), "gas": hex(300_000)},
            {"from": D, "to": ROUTER, "data": data, "value": hex(10**15), "gas": hex(g)},
        ],
        ov,
    )
    s = cs[2]
    print(f"   swap gas limit {g:>8}: ok={s['status'] == '0x1'} buyback ran={any(l['topics'][0] == BOUGHT for l in s.get('logs', []))} gasUsed={int(s['gasUsed'], 16)}")
