### Q6a - floor level and the hashrate (browser cores) it needs for a 60 s pace

| epoch | supply at start | supply at end | S=48: floor / cores for 60 s | S=56: floor / cores | S=64: floor / cores |
|---|---|---|---|---|---|
| 0 | 0 | 8 | 48 / 0 | 56 / 3 | 64 / 43 |
| 1 | 8 | 24 | 50 / 0 | 58 / 5 | 66 / 85 |
| 2 | 24 | 56 | 52 / 1 | 60 / 11 | 68 / 171 |
| 3 | 56 | 120 | 54 / 1 | 62 / 21 | 70 / 341 |
| 4 | 120 | 248 | 56 / 3 | 64 / 43 | 72 / 683 |
| 5 | 248 | 504 | 58 / 5 | 66 / 85 | 74 / 1,365 |
| 6 | 504 | 1,016 | 60 / 11 | 68 / 171 | 76 / 2,731 |
| 7 | 1,016 | 2,040 | 62 / 21 | 70 / 341 | 78 / 5,461 |
| 8 | 2,040 | 4,088 | 64 / 43 | 72 / 683 | 80 / 10,923 |
| 9 | 4,088 | 8,184 | 66 / 85 | 74 / 1,365 | 82 / 21,845 |
| 10 | 8,184 | 16,376 | 68 / 171 | 76 / 2,731 | 84 / 43,691 |
| 11 | 16,376 | 32,760 | 70 / 341 | 78 / 5,461 | 86 / 87,381 |
| 12 | 32,760 | 65,528 | 72 / 683 | 80 / 10,923 | 88 / 174,763 |
| 13 | 65,528 | 131,064 | 74 / 1,365 | 82 / 21,845 | 90 / 349,525 |
| 14 | 131,064 | 262,136 | 76 / 2,731 | 84 / 43,691 | 92 / 699,051 |
| 15 | 262,136 | 524,280 | 78 / 5,461 | 86 / 87,381 | 94 / 1,398,101 |
| 16 | 524,280 | 1,048,568 | 80 / 10,923 | 88 / 174,763 | 96 / 2,796,203 |

### Q6b - when the floor binds

| network (power-law mix) | S=48: floor binds from | S=64: floor binds from |
|---|---|---|
| 10 miners (~34 cores) | epoch 8 (supply 2,040): 75 s/mint; epoch 11: 10 min/mint, 114 days to finish it | epoch 0 (supply 0): 75 s/mint; epoch 3: 10 min/mint, 0 days to finish it |
| 100 miners (~290) | epoch 11 (supply 16,376): 71 s/mint; epoch 14: 9 min/mint, 857 days to finish it | epoch 3 (supply 56): 71 s/mint; epoch 6: 9 min/mint, 3 days to finish it |
| 1k miners (~3.9k) | epoch 15 (supply 262,136): 84 s/mint; epoch 18: 11 min/mint, 16,315 days to finish it | epoch 7 (supply 1,016): 84 s/mint; epoch 10: 11 min/mint, 64 days to finish it |
| 10k miners (~38k) | epoch 18 (supply 2,097,144): 69 s/mint; epoch 21: 9 min/mint, 107,165 days to finish it | epoch 10 (supply 8,184): 69 s/mint; epoch 13: 9 min/mint, 419 days to finish it |
