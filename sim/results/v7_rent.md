### V7 - rent ledger exactly as in SPEC sections 10-12 (reference rule: 30 % of a dead token's share to the hook, 70 % to the living), 5 000 mints, claim probability 0.2 per mint

Reference examples from the reference project's contracts (epoch boundaries, prices, the epoch-10 fork mint split, nine burnRewardAt values) reproduce exactly.

| burn prob per mint | seed | minted | alive | held ETH | owed ETH | worst owed - held (wei) | solvent | dust (wei) | ETH to hook | tokens minted by burns |
|---|---|---|---|---|---|---|---|---|---|---|
| 0.0 | 1 | 5000 | 5000 | 118.187398 | 118.187398 | 0 | OK | 0 | 55.7282 | 0 |
| 0.0 | 2 | 5000 | 5000 | 118.447644 | 118.447644 | 0 | OK | 0 | 55.7282 | 0 |
| 0.1 | 1 | 5000 | 4484 | 107.539016 | 107.539016 | 0 | OK | 1415 | 60.9819 | 374,327 |
| 0.1 | 2 | 5000 | 4491 | 108.479880 | 108.479880 | 0 | OK | 3073 | 60.5469 | 363,576 |
| 0.4 | 1 | 5000 | 3026 | 75.813312 | 75.813312 | 0 | OK | 1564 | 74.9280 | 1,589,998 |
| 0.4 | 2 | 5000 | 2986 | 75.254967 | 75.254967 | 0 | OK | 2456 | 74.9437 | 1,632,880 |
| 0.9 | 1 | 5000 | 499 | 15.807296 | 15.807296 | 0 | OK | 494 | 97.3528 | 4,459,565 |
| 0.9 | 2 | 5000 | 540 | 16.055097 | 16.055097 | 0 | OK | 503 | 105.4637 | 4,419,790 |
| 1.0 | 1 | 5000 | 1 | 0.000000 | 0.000000 | 0 | OK | 0 | 185.6798 | 4,999,000 |
| 1.0 | 2 | 5000 | 1 | 0.000000 | 0.000000 | 0 | OK | 0 | 185.6798 | 4,999,000 |
