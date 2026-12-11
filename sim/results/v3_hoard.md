### V3 - hoard handed in at t = 24 h (attacker wins every block tie), START 54, mean of 3 seeds

flat = 32 solutions at the typical level; staircase = 40 solutions, one per 0.2 bit step (the cheapest set that can land in consecutive blocks).

| miners | hoard | solutions | hoard mints in 10 min | in 30 min | in 8 h | honest mints in 3 h | work per hoard mint / typical mint | max rise of required level (bits) | pace 0.5-2 h after (s) | pace 2-8 h after (s) |
|---|---|---|---|---|---|---|---|---|---|---|
| 100 | control | 0 | 0.0 | 0.0 | 0.0 | 179.7 | - | 0.3 | 60.7 | 59.7 |
| 100 | flat | 32 | 10.3 | 24.0 | 32.0 | 147.3 | 1.00 | 1.0 | 59.8 | 60.6 |
| 100 | staircase | 40 | 39.3 | 39.3 | 40.0 | 133.0 | 6.03 | 8.0 | 69.0 | 59.9 |
| 1000 | control | 0 | 0.0 | 0.0 | 0.0 | 180.3 | - | 1.0 | 60.5 | 59.7 |
| 1000 | flat | 32 | 12.3 | 28.3 | 32.0 | 150.3 | 1.00 | 1.0 | 60.7 | 59.9 |
| 1000 | staircase | 40 | 40.0 | 40.0 | 40.0 | 140.7 | 6.03 | 8.0 | 66.7 | 59.8 |
| 10000 | control | 0 | 0.0 | 0.0 | 0.0 | 180.3 | - | 1.0 | 60.0 | 59.9 |
| 10000 | flat | 32 | 6.0 | 19.3 | 32.0 | 149.3 | 1.00 | 1.0 | 60.0 | 60.0 |
| 10000 | staircase | 40 | 39.3 | 39.3 | 40.0 | 140.3 | 6.03 | 8.0 | 66.7 | 59.9 |

### V3b - closed form: K mints in K consecutive blocks

| K | work per mint / normal mint | required level at the end (bits above start) | duration (min) |
|---|---|---|---|
| 2 | 1.00 - 1.21 | 1 | 0.4 |
| 4 | 1.00 - 1.31 | 1 | 0.8 |
| 8 | 1.21 - 1.51 | 2 | 1.6 |
| 16 | 1.67 - 2.01 | 4 | 3.2 |
| 32 | 3.36 - 4.12 | 7 | 6.4 |
| 64 | 16.87 - 21.06 | 13 | 12.8 |
| 128 | 727.19 - 900.42 | 26 | 25.6 |
