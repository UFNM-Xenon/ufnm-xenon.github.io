# January 2027 CMS release review

Leave the January readout pending until the App-host watcher has captured and
staged the real CMS ZIP. Do not commit a placeholder review or use a synthetic
fixture as release evidence.

1. On the App host, run the private `backend.january_cms_preview` export from
   `kpi-signal` against the staged December and January records and the private
   CMS first-capture log. Confirm that the retained ZIP's SHA-256 matches the
   first-capture log and staged January vintage. Review the issuer totals,
   contract counts, and any unavailable counts against the capture.
2. In the same Pages PR as the January component refresh, add
   `preview/e/january-2027-reviewed.json`. Copy exactly `url`,
   `artifact_sha256`, `first_seen_at`, and `rows_sha256` from the verified
   January vintage. Do not generate approval from Pages data or include the
   private ZIP or capture log.
3. Prepare the release in a detached Pages checkout using the staged watcher
   record. The unattended watcher cannot provide the review record on its own,
   and its first build will stop until a reviewer assembles the release.
   Run `python pipeline/site/build.py`, review the generated readout and the
   provenance in the PR, and wait for the required checks before merging. The
   build matches the review with the published vintage and aggregate rows;
   first capture is not CMS publication time.
