# V9 - buyback queue across blocks; per-block cap against pool depth

## 1. Buying ahead of a known queue and selling after it (pool 1.5366 ETH / 307,321 TOKEN)

| queue / pool ETH | queue ETH | price move of the whole buyback | blocks at 1 % per block | return on a very small stake | best stake ETH | best profit ETH | profit / queue |
|---|---|---|---|---|---|---|---|
| 2.0 % | 0.031 | 4.0 % | 4 | -6.1 % | 0.000 | 0.0000 | 0.0 % |
| 5.0 % | 0.077 | 10.3 % | 10 | -0.5 % | 0.000 | 0.0000 | 0.0 % |
| 5.3 % | 0.081 | 10.8 % | 11 | +0.0 % | 0.002 | 0.0000 | 0.0 % |
| 6.0 % | 0.092 | 12.4 % | 12 | +1.4 % | 0.131 | 0.0009 | 1.0 % |
| 8.0 % | 0.123 | 16.6 % | 16 | +5.3 % | 0.400 | 0.0090 | 7.3 % |
| 10.0 % | 0.154 | 21.0 % | 20 | +9.2 % | 0.600 | 0.0218 | 14.2 % |
| 15.0 % | 0.230 | 32.2 % | 29 | +19.4 % | 0.967 | 0.0638 | 27.7 % |
| 20.0 % | 0.307 | 44.0 % | 37 | +30.0 % | 1.237 | 0.1133 | 36.9 % |
| 30.0 % | 0.461 | 69.0 % | 53 | +52.5 % | 1.638 | 0.2237 | 48.5 % |
| 50.0 % | 0.768 | 125.0 % | 82 | +103.1 % | 2.180 | 0.4659 | 60.6 % |
| 100.0 % | 1.537 | 300.0 % | 140 | +261.0 % | 2.979 | 1.1197 | 72.9 % |

Break-even: (1 + Q/x)^2 * 0.95^2 = 1, i.e. Q/x = 1/0.95 - 1 = 5.26 %. The ratios do not depend on the
pool size. The profit is paid out of the ETH the buyback put into the pool; it is never more than a
fraction of the queue.

## 2. The opening block: a buy of V ETH at the 50 % fee

| V ETH | pool ETH after | queue left ETH | queue / pool | the buyer's result if he exits after the buyback | best profit of a second trader entering at 5 % ETH | as share of the queue |
|---|---|---|---|---|---|---|
| 0.1 | 1.587 | 0.038 | 2 % | -50 % | 0.000 | 0 % |
| 0.5 | 1.787 | 0.188 | 10 % | -43 % | 0.030 | 16 % |
| 1.0 | 2.037 | 0.375 | 18 % | -36 % | 0.129 | 34 % |
| 3.0 | 3.037 | 1.125 | 37 % | -25 % | 0.606 | 54 % |
| 10.0 | 6.537 | 3.750 | 57 % | -18 % | 2.379 | 63 % |

## 3. Queue inflow from mints against the buyback's capacity (60 s per mint, no trading, no burns)

| epoch | first id | pool ETH at epoch start (opening + all buybacks) | queue ETH per mint | per mint / pool | queue inflow ETH per day | capacity, fixed 0.04 ETH per block | capacity, fixed opening/125 = 0.0123 | 0.04 ETH as share of the pool | capacity, pool/125 per block and 1 % shift |
|---|---|---|---|---|---|---|---|---|---|
| 7 | 1,017 | 1.5 | 0.0046 | 0.30 % | 6.6 | 288 | 89 | 2.603 % | 55 |
| 8 | 2,041 | 6.2 | 0.0092 | 0.15 % | 13.2 | 288 | 89 | 0.643 % | 223 |
| 9 | 4,089 | 25.0 | 0.0184 | 0.07 % | 26.5 | 288 | 89 | 0.160 % | 898 |
| 10 | 8,185 | 100.4 | 0.0368 | 0.04 % | 53.0 | 288 | 89 | 0.040 % | 3604 |
| 11 | 16,377 | 402.1 | 0.0737 | 0.02 % | 106.1 | 288 | 89 (overrun) | 0.010 % | 14438 |
| 12 | 32,761 | 1609.4 | 0.1474 | 0.01 % | 212.3 | 288 | 89 (overrun) | 0.002 % | 57795 |
| 13 | 65,529 | 6440.1 | 0.2949 | 0.00 % | 424.6 | 288 (overrun) | 89 (overrun) | 0.001 % | 231267 |
| 14 | 131,065 | 25765.1 | 0.5898 | 0.00 % | 849.3 | 288 (overrun) | 89 (overrun) | 0.000 % | 925236 |

The 1 % shift limit needs sqrt(1.01) - 1 = 0.499 % of the pool's ETH per block from a standing start.
A fixed cap falls behind the mint income alone (epoch 13 for 0.04 ETH, epoch 11 for 0.0123 ETH) and the queue
then grows without bound; a cap that is a share of the pool never does.

