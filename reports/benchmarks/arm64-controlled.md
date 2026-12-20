# Controlled macOS arm64 benchmark

**Result** All five architecture-candidate performance budgets passed on 2026-11-26. The pair
completed 50 samples in 61 minutes and 24 seconds on an Apple M4 Pro with macOS 26.6.2.

| Metric | Electron median | Tauri median | Budget result |
| --- | ---: | ---: | --- |
| Memory after five minutes idle | 552.1 MiB | 230.8 MiB | 58.2% lower, minimum 35% |
| Workspace idle memory | 556.7 MiB | 230.8 MiB | 58.5% lower, minimum 25% |
| Workspace with idle terminal memory | 687.5 MiB | 239.5 MiB | 65.2% lower, minimum 25% |
| Installed footprint | 415.7 MiB | 163.5 MiB | 60.7% smaller, minimum 50% |
| Cold start to readiness | 709.3 ms | 276.7 ms | 61.0% faster, maximum regression 10% |
| Settled idle CPU | 0.2% | 0.3% | Tauri is below 1% |

The active-memory budget uses the smaller reduction of the two workspace rows. Both native bundles
were built from clean validation snapshot `d7c7145dcfb254f647c94f736e61f57e52638bd0` and used
equivalently optimized, locally ad-hoc signed packages. The comparison identifies each executable
and measures the installed bundle footprint. A disposable runner reused the reviewed sample and
cleanup functions, ran one app at a time, and alternated which runtime went first in each pair.
Each runtime completed five full samples per workload. All power and thermal checks at sample
boundaries recorded AC power and no warnings. The preflight observed normal workstation
background activity. The operator trace is in the ignored benchmark output directory.

[Electron medians](electron-baseline.json), [Tauri medians](tauri-promotion-arm64.json), and
[machine-validated comparison](tauri-promotion-comparison.json). The native Intel pair remains
pending. Production promotion is still **NO-GO** while the other readiness gates are open. Repeat
the performance test against the parity-complete candidate before stable cutover.
