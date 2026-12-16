# Component Tracker methodology

Receipt payloads are append-only. New receipt/2 payloads use compact, sorted UTF-8 JSON and decimal strings for numbers. Legacy receipts keep their original bytes and digest, without schema migration in place. Independent RFC 3161 timestamps prove the fingerprint existed by the earliest successfully verified timestamp. OpenTimestamps is separate; a pending proof is not a confirmed Bitcoin timestamp. Git committer time alone does not independently establish when a forecast existed.

See [source terms](sources.md).

An OpenTimestamps upgrade is published only after the client verifies its Bitcoin attestation against a trusted local Bitcoin node. The hosted upgrade runner has no configured node; it will not publish upgrades and will retry from the original proofs.
