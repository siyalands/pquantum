import random
random.seed(7)
def is_prime(n):
    if n < 2: return False
    for q in (2,3,5,7,11,13,17,19,23,29,31,37):
        if n % q == 0: return n == q
    d, s = n-1, 0
    while d % 2 == 0: d //= 2; s += 1
    for _ in range(24):
        a = random.randrange(2, n-1); x = pow(a, d, n)
        if x in (1, n-1): continue
        for _ in range(s-1):
            x = x*x % n
            if x == n-1: break
        else: return False
    return True
def add(P, Q, a, p):
    if P is None: return Q
    if Q is None: return P
    if P[0] == Q[0]:
        if (P[1] + Q[1]) % p == 0: return None
        l = (3*P[0]*P[0] + a) * pow(2*P[1], -1, p) % p
    else:
        l = (Q[1]-P[1]) * pow(Q[0]-P[0], -1, p) % p
    x = (l*l - P[0] - Q[0]) % p
    return (x, (l*(P[0]-x) - P[1]) % p)
def mul(k, P, a, p):
    R = None
    while k:
        if k & 1: R = add(R, P, a, p)
        P = add(P, P, a, p); k >>= 1
    return R
out = ['// SPDX-License-Identifier: MIT', 'pragma solidity ^0.8.24;', 'import "../src/Lock.sol";', 'contract LockTest {', '  Lock l;', '  function setUp() public { l = new Lock(); }']
for bits in (64, 72, 80, 96, 128, 256):
    while True:
        p = random.getrandbits(bits) | (1 << (bits-1)) | 3
        if is_prime(p): break
    a = random.randrange(p); b = random.randrange(p)
    x = random.randrange(p)
    while True:
        rhs = (x*x*x + a*x + b) % p; y = pow(rhs, (p+1)//4, p)
        if y*y % p == rhs: break
        x += 1
    k = random.getrandbits(bits) | (1 << (bits-1))
    P = mul(k, (x, y), a, p)
    out.append(f'  function test_correct_{bits}() public view {{ require(l.mulCheck({p},{a},{x},{y},{k},{P[0]},{P[1]})); require(!l.mulCheck({p},{a},{x},{y},{k-1},{P[0]},{P[1]})); }}')
    out.append(f'  function test_gas_{bits}() public view {{ l.verify({p},{a},{b},{x},{y},address(0xBEEF),{k}); }}')
out.append('}')
open('test/Lock.t.sol', 'w').write('\n'.join(out) + '\n')
