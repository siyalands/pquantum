### V6 - cost of finding a prime-order curve (miner side), measured with sim/lock_reference.py

Counters are tried in order; a curve with a 2-torsion point (even order) is discarded by a root test
(about 2/3 of all curves); the rest are counted by baby-step giant-step over the Hasse interval.
Group operations are affine additions; the solve column is sqrt(pi*p/4).

| level | locks | counters tried (mean) | 1.575 x bits | curves counted (mean) | group ops per count | 2.5 x p^(1/4) | group ops per lock (mean) | group ops to solve | search / solve |
|---|---|---|---|---|---|---|---|---|---|
| 40 | 12 | 32 | 63 | 10 | 1,915 | 2,476 | 19,948 | 869,293 | 2.29% |
| 44 | 12 | 69 | 69 | 22 | 3,827 | 5,017 | 83,869 | 3,569,284 | 2.35% |
| 48 | 12 | 90 | 76 | 30 | 7,422 | 9,909 | 220,819 | 13,922,067 | 1.59% |
| 52 | 12 | 67 | 82 | 22 | 13,625 | 18,144 | 295,210 | 46,681,752 | 0.63% |
| 54 | 12 | 44 | 85 | 15 | 19,618 | 25,966 | 292,642 | 95,601,226 | 0.31% |
| 56 | 6 | 80 | 88 | 28 | 25,959 | 34,516 | 713,885 | 168,927,588 | 0.42% |
| 60 | 6 | 99 | 94 | 31 | 61,430 | 81,312 | 1,883,868 | 937,512,918 | 0.20% |
| 64 | 6 | 127 | 101 | 40 | 120,364 | 162,917 | 4,874,726 | 3,763,540,887 | 0.13% |

### V6b - extrapolation (same method: tries = 1.575 x bits, one third counted, 2.5 x p^(1/4) operations per count)

| level | counters tried | group ops per lock | group ops to solve | search / solve |
|---|---|---|---|---|
| 72 | 113 | 2.19e+07 | 4.76e+10 | 0.046% |
| 80 | 126 | 9.49e+07 | 7.24e+11 | 0.013% |
| 90 | 142 | 6.08e+08 | 2.35e+13 | 0.0026% |
| 100 | 158 | 4.16e+09 | 8.91e+14 | 0.00047% |
| 128 | 202 | 6.73e+11 | 1.42e+19 | 4.7e-06% |
| 160 | 252 | 2.29e+14 | 1.06e+24 | 2.2e-08% |
| 192 | 302 | 7.04e+16 | 6.91e+28 | 1e-10% |
| 256 | 403 | 5.4e+21 | 2.29e+38 | 2.4e-15% |
