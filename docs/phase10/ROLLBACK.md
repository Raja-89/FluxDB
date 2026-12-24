# Rollback

Treat failed readiness, repeated 5xx, identity mismatch, corruption, stale assets, bad TLS, unexpected ports or quota bypass as stop conditions.

1. Deny public ingress first. Run `bash scripts/cloud.sh close`. Save the current image ID, state directory, UUID, Compose files, diagnostic counters and sanitized logs. Keep the previous release and volume.
2. For an image-only regression with compatible storage, unchanged Compose configuration and a recorded previous tag, run `bash scripts/cloud.sh rollback`. The switch uses the retained local image and waits for healthy services on loopback. It makes that tag the selected candidate. A second rollback toggles the two recorded tags. Check the recorded tags before repeating.
3. If an upgrade failed before the current tag changed, the previous pointer may refer to an older release. Check the saved current tag and image ID first. Copy the known-good current tag into the candidate file, then run up. Use the matching old checkout for configuration changes. The image switch cannot revert a bind-mounted proxy configuration, external certificate or disk format.
4. For incompatible storage, use [a fresh verified restore](BACKUP_RESTORE.md) and the matching release. Keep the original directory intact. Never run an older binary against an unverified newer volume.
5. Verify primary identity, canary, HTTPS, isolated writes, expiry, read-only replica and monitoring where enabled. Reopen only through the approved release procedure. Capture the outage and evidence. A single VM has maintenance downtime and no automatic failover.
