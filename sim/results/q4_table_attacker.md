### Q4 - precomputing attacker (5% raw hash, 10^4x speed-up at its table level), hours 12-36

| controller | honest level L0 | table level - L0 (bits) | attacker share of mints | closed form 1-2^(-d/2) | pace s | mean required lvl | mints |
|---|---|---|---|---|---|---|---|
| locked | 76 | +0 | 62% | 0% | 66.7 | 76.8 | 1296 |
| locked | 76 | +2 | 79% | 50% | 64.4 | 78.4 | 1342 |
| locked | 76 | +4 | 93% | 75% | 61.8 | 80.1 | 1398 |
| locked | 76 | +8 | 99% | 94% | 60.3 | 84.0 | 1432 |
| ASERT k=8 | 76 | +0 | 23% | 0% | 59.9 | 76.8 | 1443 |
| ASERT k=8 | 76 | +2 | 68% | 50% | 60.0 | 78.3 | 1440 |
| ASERT k=8 | 76 | +4 | 88% | 75% | 60.0 | 80.1 | 1440 |
| ASERT k=8 | 76 | +8 | 98% | 94% | 60.0 | 84.0 | 1440 |
| ASERT k=8 + 1-block streak | 76 | +0 | 22% | 0% | 60.1 | 76.8 | 1437 |
| ASERT k=8 + 1-block streak | 76 | +2 | 70% | 50% | 60.0 | 78.3 | 1440 |
| ASERT k=8 + 1-block streak | 76 | +4 | 88% | 75% | 60.0 | 80.1 | 1440 |
| ASERT k=8 + 1-block streak | 76 | +8 | 98% | 94% | 60.0 | 84.0 | 1440 |
