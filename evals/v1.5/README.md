# Follow-up acceptance

The eight questions in packet.json form four two-turn conversations about synthetic notes. The accompanying rubric and SHA256SUMS were fixed before the first live run. The retrieval implementer did not author the packet. The local test uses an isolated library, the address-bound chat credential, keyword search and a trace limiting provider attempts. Reviewers receive the synthetic source, question, answer and actual citations without build labels. Rechecks of known misses are reported separately.

Run the hash and case checks with the following command.

```sh
cargo test --locked --manifest-path src-tauri/Cargo.toml --lib evaluation_v086::v150::frozen_packet -- --exact
```

Live acceptance is opt-in. Set INKSTONE_150_LIVE=1 and INKSTONE_150_REPORT to an unused absolute JSON path, then run the ignored evaluation_v086::v150::live_followups test only after agreeing to the provider costs.
