# Knowledge graph development checks

From the source root run `python3 -B evals/v3.2/record_probe.py` for a deterministic SQLite control over the 100 published synthetic notes in v3.1-rc. Only the original input digest is accepted. No API or user data is used. The parser and question grammar know the format, so this is a development control. It checks 24 lookup, comparison and sum results, 84 required citations and extra identity anchors. It skips 16 correction and unknown-attribute questions. It does not measure general model accuracy. The auxiliary correction, duty roster and permission checks simulate transitions.

## Managed-space comparison

Run from the source root with the Rust toolchain and project prerequisites installed.

```sh
cargo test --locked --manifest-path src-tauri/Cargo.toml --lib managed_graph_coverage -- --ignored --nocapture
cargo test --locked --manifest-path src-tauri/Cargo.toml --lib rc31_local_retrieval -- --ignored --nocapture
```

The first test creates a temporary managed space, indexes 100 synthetic notes, applies local rules, simulates acceptance of all 984 facts and reopens the same graph with space integration off and on. Each question uses the local graph route if supported, otherwise document retrieval with a 6,000-character generation context. The second test independently reproduces the legacy lexical control. No external model, embeddings or paid reranker are used.

| Required original quotes present for the whole question | Off | On | On-device graph answers |
| --- | --- | --- | --- |
| ID lookup | 7/8 | 8/8 | 8 |
| Comparison | 8/8 | 8/8 | 8 |
| Aggregation | 4/8 | 8/8 | 8 |
| Correction | 8/8 | 8/8 | 0 |
| Missing attribute, empty generation context | 8/8 | 8/8 | 0 |

In the RC run, full evidence rose from 27/32 to 32/32, covering 78/92 and 92/92 required original quotes respectively. The 40-question loops took 1.55 s and 4.50 s on the test machine, excluding setup and review. These are development results on familiar notes. The first three categories also have separate value assertions in the Rust graph query tests. Corrections still rely on the document route. An empty context does not measure model abstention. No claim about unseen documents, real providers or manual review effort follows from this comparison.
