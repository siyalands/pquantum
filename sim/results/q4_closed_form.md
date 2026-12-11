### Q4a - one table on a fixed curve

| table size T | memory (16 B/entry) | speed-up per solve | build cost (honest solves) | break-even: own mints at this curve |
|---|---|---|---|---|
| 2^10 | 16 KB | 15x | 44 | 47 |
| 2^16 | 1 MB | 118x | 350 | 353 |
| 2^20 | 17 MB | 470x | 1,398 | 1,401 |
| 2^25 | 537 MB | 2,659x | 7,911 | 7,914 |
| 2^30 | 17 GB | 15,043x | 44,751 | 44,754 |
| 2^36 | 1 TB | 120,342x | 358,007 | 358,010 |
| 2^40 | 18 TB | 481,367x | 1,432,028 | 1,432,031 |

### Q4b - optimal table for M mints on one curve (memory is NOT the limit)

| mints the attacker takes on ONE curve (M) | optimal T | memory | total advantage (honest work / attacker work) |
|---|---|---|---|
| 8 | 13 | 204 B | 0.8x |
| 64 | 102 | 2 KB | 2.3x |
| 512 | 817 | 13 KB | 6.6x |
| 1,440 | 2,297 | 37 KB | 11.0x |
| 4,096 | 6,533 | 105 KB | 18.6x |
| 10,080 | 16,078 | 257 KB | 29.1x |
| 32,768 | 52,266 | 836 KB | 52.5x |
| 262,144 | 418,131 | 7 MB | 148.4x |

### Q4c - absolute numbers (GPU = 2^32 ops/s, $2/GPU-h)

| level b | one honest solve | mints wanted M (1 day / 1 week at 60 s) | build table (optimal T) | each solve afterwards | total attacker vs honest |
|---|---|---|---|---|---|
| 60 | 0.2 core-h / 0.222 GPU-s | 1,440 | 0.00403 GPU-h ($0.01) | 0.0101 GPU-s | 0.00805 GPU-h vs 0.0886 GPU-h honest |
| 60 | 0.2 core-h / 0.222 GPU-s | 10,080 | 0.0107 GPU-h ($0.02) | 0.00381 GPU-s | 0.0213 GPU-h vs 0.62 GPU-h honest |
| 70 | 5.0 core-h / 7.09 GPU-s | 1,440 | 0.129 GPU-h ($0.26) | 0.322 GPU-s | 0.258 GPU-h vs 2.84 GPU-h honest |
| 70 | 5.0 core-h / 7.09 GPU-s | 10,080 | 0.341 GPU-h ($0.68) | 0.122 GPU-s | 0.682 GPU-h vs 19.8 GPU-h honest |
| 80 | 161.3 core-h / 227 GPU-s | 1,440 | 4.12 GPU-h ($8.25) | 10.3 GPU-s | 8.25 GPU-h vs 90.7 GPU-h honest |
| 80 | 161.3 core-h / 227 GPU-s | 10,080 | 10.9 GPU-h ($21.82) | 3.9 GPU-s | 21.8 GPU-h vs 635 GPU-h honest |
| 90 | 5,161.3 core-h / 7.26e+03 GPU-s | 1,440 | 132 GPU-h ($263.92) | 330 GPU-s | 264 GPU-h vs 2.9e+03 GPU-h honest |
| 90 | 5,161.3 core-h / 7.26e+03 GPU-s | 10,080 | 349 GPU-h ($698.26) | 125 GPU-s | 698 GPU-h vs 2.03e+04 GPU-h honest |

### Q4d - share of mints a precomputing miner takes at steady state

| attacker raw hash (share of network) | mints at one curve | advantage A | steady-state share of mints ~ phi*A/(1-phi+phi*A) |
|---|---|---|---|
| 1% | 1,440 | 11x | 10% |
| 1% | 10,080 | 29x | 23% |
| 5% | 1,440 | 11x | 37% |
| 5% | 10,080 | 29x | 61% |
| 20% | 1,440 | 11x | 73% |
| 20% | 10,080 | 29x | 88% |

### Q4e - mitigations

| mitigation | effect on precomputation | cost |
|---|---|---|
| several curves per level, chosen by address | none: addresses are free, attacker grinds an address that maps to the curve he has a table for | small |
| K fixed curves per level, rotating seed | advantage / sqrt(K) at best (attacker builds K tables); storage K x levels on chain | large on-chain table |
| lock depends on a recent checkpoint | none against tables (same group: a table solves ANY point on that curve); it does make hoards expire | small; adds stale work |
| raise the level | none: build cost in honest-solve units is level-independent (1.37 sqrt(T)) | - |
| fresh curve per checkpoint (every R mints) | caps advantage at ~0.29 sqrt(R); R<=12 gives none; but miners mid-solve lose work at every switch | needs on-chain order check (below) |
| **curve per lock**: a,b = H(address, nonce, level, i); miner finds i with prime order and supplies n; contract checks n prime, n in Hasse interval, n*G = O, n != p, p^k != 1 mod n for k<=20, a,b != 0 | removes batch advantage completely; solutions still never expire | miner: ~1.6*b point-counts of 4*p^(1/4) ops each (8% at 48 bits, 0.7% at 64, <0.1% at 80); contract: one extra scalar multiplication + a few modexps |

### Q4f - overhead of per-lock curves (BSGS point counting, P(prime order) ~ 0.44/ln p)

| level | expected curves tried | point counting / rho work |
|---|---|---|
| 40 | 63 | 27.78% |
| 48 | 76 | 8.33% |
| 56 | 88 | 2.43% |
| 64 | 101 | 0.69% |
| 80 | 126 | 0.05% |
| 96 | 151 | 0.00% |
