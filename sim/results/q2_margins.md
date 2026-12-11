### Q2 - margin policy (each miner gets a random margin; same run)

| scenario | controller | margin bits | mint/hash all | mint/hash small (<3 cores) | mint/hash big (>=30 cores) | median wait found->mint (min) |
|---|---|---|---|---|---|---|
| S48 N1000 14d (floor never binds) | locked | +0 | 1.54 | 1.70 | 1.32 | 0.0 |
| S48 N1000 14d (floor never binds) | locked | +1 | 1.14 | 1.29 | 0.92 | 0.0 |
| S48 N1000 14d (floor never binds) | locked | +2 | 0.86 | 0.91 | 0.87 | 0.0 |
| S48 N1000 14d (floor never binds) | locked | +4 | 0.49 | 0.59 | 0.41 | 0.0 |
| S48 N1000 14d (floor never binds) | locked | all | dead 0.0% | held-at-end 0.0% | in-progress-at-end 9.9% | pace 75s |
| S48 N1000 14d (floor never binds) | ASERT k=8 | +0 | 1.62 | 1.53 | 1.70 | 0.0 |
| S48 N1000 14d (floor never binds) | ASERT k=8 | +1 | 1.15 | 1.11 | 1.18 | 0.0 |
| S48 N1000 14d (floor never binds) | ASERT k=8 | +2 | 0.83 | 0.82 | 0.83 | 0.0 |
| S48 N1000 14d (floor never binds) | ASERT k=8 | +4 | 0.44 | 0.45 | 0.43 | 0.0 |
| S48 N1000 14d (floor never binds) | ASERT k=8 | all | dead 0.1% | held-at-end 0.4% | in-progress-at-end 4.4% | pace 60s |
| S60 N100 7d (floor binds from epoch ~5) | locked | +0 | 1.66 | 1.44 | - | 0.0 |
| S60 N100 7d (floor binds from epoch ~5) | locked | +1 | 1.08 | 0.95 | - | 0.0 |
| S60 N100 7d (floor binds from epoch ~5) | locked | +2 | 0.96 | 1.05 | - | 0.0 |
| S60 N100 7d (floor binds from epoch ~5) | locked | +4 | 0.53 | 0.55 | - | 0.0 |
| S60 N100 7d (floor binds from epoch ~5) | locked | all | dead 1.2% | held-at-end 0.0% | in-progress-at-end 8.3% | pace 432s |
| S60 N100 7d (floor binds from epoch ~5) | ASERT k=8 | +0 | 1.61 | 1.46 | - | 0.0 |
| S60 N100 7d (floor binds from epoch ~5) | ASERT k=8 | +1 | 1.18 | 1.06 | - | 0.0 |
| S60 N100 7d (floor binds from epoch ~5) | ASERT k=8 | +2 | 0.89 | 0.88 | - | 0.0 |
| S60 N100 7d (floor binds from epoch ~5) | ASERT k=8 | +4 | 0.52 | 0.54 | - | 0.0 |
| S60 N100 7d (floor binds from epoch ~5) | ASERT k=8 | all | dead 2.3% | held-at-end 0.0% | in-progress-at-end 7.3% | pace 413s |
