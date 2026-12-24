# Offline backup and restore

The app is disposable and synthetic. Plan one maintenance window per day while active and a backup before every upgrade. A daily schedule implies up to 24 hours between copies, with no guaranteed recovery time. Session cookies, indexes and timers are never recovered. Most demonstration keys will already have expired by recovery.

## Backup

1. Close external ingress, then run `bash scripts/cloud.sh close` if previously published. Confirm the primary is healthy and has disk space.
2. Run `bash scripts/cloud.sh backup`. It stops admission, stops any follower, requests SAVE, stops the primary, obtains the database lock, verifies a private copy, writes an archive and checksums under FLUX_STATE and restarts the project on loopback. Retain only directories with a completed SHA256SUMS and a passing verification. An interrupted backup can leave services stopped. Verify the reason before restarting.
3. Copy the completed backup directory over a restricted encrypted channel to a separate encrypted device. Run `sha256sum -c SHA256SUMS` inside both copies. Store an authenticated checksum and the pinned identity separately. A checksum next to the data does not authenticate a malicious change. Keep the exact source, image ID, compatible configuration and release tag separately.
4. Keep at most three daily application copies and remove application copies older than 72 hours after verifying a newer copy. Enforce that rotation on both devices. Provider snapshots have separate retention. Review or disable them where possible. The helper creates backups on demand and never deletes old ones.

## Restore into a fresh project

Use only an operator-trusted archive. Preserve the old volume. Replace the example paths and use another free loopback port.

```bash
backup=/secure/verified/backup-YYYYMMDDTHHMMSSZ
export FLUX_STATE=/secure/new-restore-state
export FLUX_MODE=lite DEMO_HTTPS_PORT=9543
bash scripts/cloud.sh init
bash scripts/cloud.sh build
bash scripts/cloud.sh restore "$backup"
bash scripts/cloud.sh check
```

Restore validates outer hashes, requires an unused named volume, extracts with Python's data filter and checks the inner SHA256.json, database format, checksums and identity before serving. The original volume is never overwritten. Compare the recorded UUID with the independent record. Verify the expected non-expiring synthetic canary and confirm expired keys stay absent. If a check fails, quarantine the new project. Never edit WAL bytes, unpin the identity or silently initialize an empty replacement.

Use a fresh release with compatible storage. The cloud project generates new role files and a local TLS certificate. Reinstall the approved production certificate separately. Cut over only after verification and authorization. Keep the old project isolated until rollback is no longer needed.
