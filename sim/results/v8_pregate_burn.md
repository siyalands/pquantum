# V8 - TOKEN outstanding at the pool opening (pre-gate burns)

Model: sim/rent_reference.py to 1016 mints; LAUNCH_PRICE 0.000005 ETH; reserve = 75 % of hook income;
dump = all outstanding TOKEN sold into the fresh pool (x*y=k), fee on the ETH side.

## 1. One token: burn in its own epoch (1000 TOKEN) or hold to the gate

| epoch | tokens | mint price ETH | cost of 1000 TOKEN by mint-and-burn, % of LAUNCH_PRICE | rent earned by mint 1016 if held (no burns) ETH | burn reward at the gate TOKEN | TOKEN price at which burning early beats holding | rent in epoch 7 alone ETH |
|---|---|---|---|---|---|---|---|
| 0 | 8 | 0.00007 | 1.4 % | 0.01411 | 15.6 | 2.87x | 0.01434 |
| 1 | 16 | 0.00016 | 3.2 % | 0.01389 | 31.2 | 2.87x | 0.01434 |
| 2 | 32 | 0.00048 | 9.6 % | 0.01344 | 62.5 | 2.87x | 0.01434 |
| 3 | 64 | 0.00112 | 22.4 % | 0.01254 | 125.0 | 2.87x | 0.01434 |
| 4 | 128 | 0.00240 | 48.0 % | 0.01075 | 250.0 | 2.87x | 0.01434 |
| 5 | 256 | 0.00496 | 99.2 % | 0.00717 | 500.0 | 2.87x | 0.01434 |
| 6 | 512 | 0.01008 | 201.6 % | 0.00000 | 1000.0 | - | 0.01434 |

Burning early gives up the rent column and keeps (1000 - reward at the gate) more TOKEN. 1000 TOKEN are
0.005 ETH at LAUNCH_PRICE; one epoch of rent is 0.0143 ETH.

## 2. Scenarios at the opening

| behaviour | S = TOKEN outstanding | reserve R ETH | T in pool | S / T | gross ETH a full dump removes | price after, % of LAUNCH_PRICE | sellers receive at 50 % / 5 % fee ETH | ETH per 1000 TOKEN (5 % fee, average) |
|---|---|---|---|---|---|---|---|---|
| nobody burns | 0 | 1.5366 | 307,321 | - | - | - | - | - |
| 5 % burn in own epoch | 50,000 | 1.5895 | 317,905 | 0.16 | 0.216 (14 %) | 74.7 % | 0.108 / 0.205 | 0.00410 |
| 10 % burn in own epoch | 101,000 | 1.6426 | 328,529 | 0.31 | 0.386 (24 %) | 58.5 % | 0.193 / 0.367 | 0.00363 |
| 25 % burn in own epoch | 253,000 | 1.8054 | 361,084 | 0.70 | 0.744 (41 %) | 34.6 % | 0.372 / 0.707 | 0.00279 |
| 50 % burn in own epoch | 507,000 | 2.0743 | 414,851 | 1.22 | 1.141 (55 %) | 20.3 % | 0.570 / 1.084 | 0.00214 |
| 90 % burn in own epoch | 914,000 | 2.5068 | 501,353 | 1.82 | 1.619 (65 %) | 12.5 % | 0.809 / 1.538 | 0.00168 |
| epochs 0-4 all burn in own epoch (cheap mints) | 248,000 | 2.8082 | 561,631 | 0.44 | 0.860 (31 %) | 48.1 % | 0.430 / 0.817 | 0.00330 |
| epochs 0-5 all burn in own epoch | 504,000 | 5.1140 | 1,022,796 | 0.49 | 1.688 (33 %) | 44.9 % | 0.844 / 1.604 | 0.00318 |
| 10 % of holders burn at the gate | 68,125 | 1.5366 | 307,321 | 0.22 | 0.279 (18 %) | 67.0 % | 0.139 / 0.265 | 0.00389 |
| epoch 6 holders burn at the gate | 511,000 | 1.5366 | 307,321 | 1.66 | 0.960 (62 %) | 14.1 % | 0.480 / 0.912 | 0.00178 |
| everyone holds, then all burn at the gate (= maximum if burning is closed before the gate) | 681,625 | 1.5366 | 307,321 | 2.22 | 1.059 (69 %) | 9.7 % | 0.530 / 1.006 | 0.00148 |
| everyone burns in own epoch (maximum today) | 1,015,000 | 5.1140 | 1,022,796 | 0.99 | 2.547 (50 %) | 25.2 % | 1.274 / 2.420 | 0.00238 |

## 3. Burning closed until the pool is open

- clock not frozen: the most that can be burned in the opening block is the 'all burn at the gate' row.
- clock frozen until the gate (every pre-gate token still worth 1000): S = 1,015,000, a full dump removes 1.179 ETH (77 %), price after 5.4 % of LAUNCH_PRICE.

## 4. Same dump against the reference pool depth

| S | this design (1.537 ETH / 307,321 TOKEN) | reference (5 ETH / 1,000,000 TOKEN) |
|---|---|---|
| 50,000 | 0.215 (14 %) | 0.238 (5 %) |
| 200,000 | 0.606 (39 %) | 0.833 (17 %) |
| 500,000 | 0.952 (62 %) | 1.667 (33 %) |
| 682,625 | 1.060 (69 %) | 2.028 (41 %) |
| 1,015,000 | 1.179 (77 %) | 2.519 (50 %) |

