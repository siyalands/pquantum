### Q3 - hoard dump at t=24h, N=1000, mean of 3 seeds

| controller | hoard | solutions handed over | hoard mints in 30 min | hoard mints in 6 h | honest mints in 3 h | work per hoard mint / typical mint | max required rise (bits) | pace 0.5-6 h after (s) |
|---|---|---|---|---|---|---|---|---|
| locked | control | 0 | 0.0 | 0.0 | 155.7 | - | 3.3 | 69.9 |
| locked | flat | 32 | 20.3 | 32.0 | 129.7 | 1.00 | 3.3 | 69.2 |
| locked | deep staircase | 81 | 57.7 | 59.7 | 0.7 | 245960948.18 | 40.7 | 2475.0 |
| ASERT k=8 | control | 0 | 0.0 | 0.0 | 181.3 | - | 1.0 | 60.2 |
| ASERT k=8 | flat | 32 | 23.7 | 32.0 | 150.3 | 1.00 | 1.0 | 60.3 |
| ASERT k=8 | deep staircase | 40 | 39.7 | 40.0 | 141.3 | 9.81 | 7.7 | 61.9 |
| ASERT k=8 + 1-block streak | control | 0 | 0.0 | 0.0 | 182.3 | - | 1.0 | 59.7 |
| ASERT k=8 + 1-block streak | flat | 32 | 29.0 | 32.0 | 150.0 | 1.00 | 1.0 | 59.9 |
| ASERT k=8 + 1-block streak | deep staircase | 40 | 36.3 | 40.0 | 142.0 | 9.81 | 10.0 | 60.8 |

### Q3b - closed form: average work per mint of a K-mint burst in consecutive blocks (1 = one normal mint)

| K | plan streak, timer restarts each mint | plan streak, partial cooling kept | short streak (cool 24 s, partial kept) | ASERT k=8 alone |
|---|---|---|---|---|
| 2 | 1.5 | 1.5 | 1.5 | 1.21 |
| 4 | 3.8 | 3.8 | 2.2 | 1.31 |
| 8 | 31.9 | 17.9 | 5.6 | 1.58 |
| 16 | 4,095.9 | 784.9 | 47.8 | 2.37 |
| 32 | 34,816.0 | 25,736.5 | 6,143.9 | 5.93 |
