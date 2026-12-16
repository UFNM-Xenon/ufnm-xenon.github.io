# Component Tracker methodology

Receipt payloads are append-only. New receipt/2 payloads use compact, sorted UTF-8 JSON and decimal strings for numbers. Legacy receipts keep their original bytes and digest, without schema migration in place. Independent RFC 3161 timestamps prove the fingerprint existed by the earliest successfully verified timestamp. OpenTimestamps is separate; a pending proof is not a confirmed Bitcoin timestamp. Git committer time alone does not independently establish when a forecast existed.

See [source terms](sources.md).

An OpenTimestamps upgrade is published only after the client verifies its Bitcoin attestation against a trusted local Bitcoin node. The hosted upgrade runner has no configured node; it will not publish upgrades and will retry from the original proofs.

The [component methodology](/components/methodology/) documents the mapping, publication-time limits, baseline definitions, interval coverage and known data gaps. The scoreboard keeps fully observed nowcasts separate from partial forecasts. Only human-confirmed resolutions contribute to headline metrics, using the earliest receipt for each target.

Each company history chart has a visible monthly value table, with a source link and capture metadata for every value.

The Pages root and its company and methodology routes are the existing research pilot; component-specific routes stay under `/components/` so deployment does not replace that pilot. Stable links under `/receipts/` do not change when component detail pages are regenerated.

To change a receipt's displayed status, append `receipts/annotations/<receipt_id>/000001.json` with the receipt ID, status and a public note. Increment the six-digit revision for each new annotation and include its ISO 8601 UTC publication time as `annotated_utc`. The latest annotation that sets a status wins; older notes stay visible and the original annotation and receipt stay untouched. The receipt feed uses the latest recorded timestamp across the receipt's anchor, resolution and annotations. A void requires a public reason. A replacement receipt still uses its payload's `supersedes` field to link the versions.
