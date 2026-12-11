# Non-normative helper: turns sim/results/lock_vectors.json into a forge test for docs/seed/LockVerifier.sol.
# Run from the repository root:  python3 docs/seed/gen_vectors_test.py <forge project>/test/Vectors.t.sol
# (the test imports ../src/LockVerifier.sol; no forge-std needed; foundry.toml: via_ir = true, evm_version = "osaka").
import json, sys
d = json.load(open('sim/results/lock_vectors.json'))
t = json.load(open('curves/table.json'))
P = {c['bits']: int(c['p']) for c in t['curves']}
code = {'BadCurve': 1, 'BadOrder': 2, 'BadSolution': 3}
o = ['// SPDX-License-Identifier: MIT', 'pragma solidity ^0.8.24;', 'import "../src/LockVerifier.sol";', 'contract VectorsTest {',
     '  LockVerifier l;', '  event Gas(string what, uint256 level, uint256 gas);',
     '  event Parts(uint256 level, uint256 shape, uint256 prime, uint256 h2c, uint256 mulN, uint256 mulK);',
     '  function setUp() public { l = new LockVerifier(); }']
col = d['collection']; cid = d['chainId']
def addr(a): return f'address(uint160({int(a,16)}))'
for i, v in enumerate(d['accepted']):
    p = P[v['level']]
    args = f"{p},{cid},{addr(col)},{addr(v['miner'])},{v['level']},{v['serial']},{v['counter']},{int(v['n'],16)},{int(v['k'],16)}"
    o.append(f"  function test_accept_{i}_L{v['level']}() public {{ (uint8 e, bytes32 c) = l.verifyLock({args}); require(e == 0, 'err'); require(c == {v['commit']}, 'commit'); "
             f"(uint256 gx, uint256 gy) = l.hashToCurve(keccak256('lock.v1.g'), {v['root']}, {int(v['b'],16)}, {p}); require(gx == {int(v['Gx'],16)} && gy == {int(v['Gy'],16)}, 'G'); "
             f"(uint256 px, uint256 py) = l.hashToCurve(keccak256('lock.v1.p'), {v['root']}, {int(v['b'],16)}, {p}); require(px == {int(v['Px'],16)} && py == {int(v['Py'],16)}, 'P'); "
             f"require(keccak256(abi.encode(keccak256('lock.v1.seed'), c, bytes32({v['blockhash']}))) == {v['seed']}, 'seed'); "
             f"require(keccak256(abi.encode(keccak256('lock.v1.seed.fallback'), c)) == {v['seedFallback']}, 'fb'); "
             f"(uint256 g,) = l.gasVerify({args}); emit Gas('verify', {v['level']}, g); "
             f"(uint256 a1, uint256 a2, uint256 a3, uint256 a4, uint256 a5) = l.gasParts({p}, {v['root']}, {int(v['n'],16)}, {int(v['k'],16)}); emit Parts({v['level']}, a1, a2, a3, a4, a5); }}")
for i, v in enumerate(d['orderOnly']):
    p = P[v['level']]; n = int(v['n'],16)
    args = f"{p},{cid},{addr(col)},{addr(v['miner'])},{v['level']},{v['serial']},{v['counter']},{n},{n-1}"
    o.append(f"  function test_order_{i}_L{v['level']}() public {{ require(l.isPrime({n}) && l.orderShapeOk({n},{p}), 'order'); (uint256 g, uint8 e) = l.gasVerify({args}); require(e == 3, 'expected only the k check to fail'); emit Gas('verify (k = n-1)', {v['level']}, g); "
             f"(uint256 a1, uint256 a2, uint256 a3, uint256 a4, uint256 a5) = l.gasParts({p}, {v['root']}, {n}, {n-1}); emit Parts({v['level']}, a1, a2, a3, a4, a5); }}")
for i, v in enumerate(d['rejected']):
    p = P[v['level']]
    args = f"{p},{cid},{addr(col)},{addr(v['miner'])},{v['level']},{v['serial']},{v['counter']},{int(v['n'],16)},{int(v['k'],16)}"
    o.append(f"  function test_reject_{i}() public view {{ (uint8 e,) = l.verifyLock({args}); require(e == {code[v['expect']]}, 'wrong error'); }} // {v['name']}")
bases = d['mrBasesExample']
o.append('}')
open(sys.argv[1] if len(sys.argv) > 1 else 'Vectors.t.sol', 'w').write('\n'.join(o) + '\n')
print(len(o))
