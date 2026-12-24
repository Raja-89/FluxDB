# Offline recovery drill

Use a trusted host and a complete stopped primary directory. Stop application writes first, allow the primary to terminate cleanly, then keep the original untouched until validation finishes. Always run against the matching storage version with the correct SHARDS and MAX_BYTES. An operator who knows the external identity should export EXPECTED_DB_ID first. Commands assume a native Release build and a stopped directory named data.

```sh
export FLUXDB_BIN="$PWD/build/fluxdb"
"$FLUXDB_BIN" --version
python3 scripts/storage.py inspect data
python3 scripts/storage.py backup data backup-01
python3 scripts/storage.py verify backup-01
python3 scripts/storage.py restore backup-01 restored-01
DATA_DIR="$PWD/restored-01" "$FLUXDB_BIN" --verify
```

Inspection reports storage version, UUID, generation and sequence. Backup and restore require an absent destination outside the source. The tool locks the source directory, copies the three required regular files to private temporary storage, checks SHA-256 digests and invokes the actual offline v2 decoder. It rejects incomplete tails even where startup could recover automatically. Verification and restore additionally require the stored digest manifest. An offline copy needs scratch capacity for the directory, destination and decoded state. Protect the digest file alongside the backup. Checksums do not authenticate an untrusted backup.

For the named volume, prepare an empty writable staging directory owned by the application UID. Stop the whole project with docker compose stop. Use a one-off primary with its normal data volume and a separate staging mount. Avoid docker compose down -v on any database you intend to retain.

```sh
docker compose run --rm --no-deps -v "$PWD/staging:/backup" primary python storage.py backup /data /backup/point-01
docker compose run --rm --no-deps -v "$PWD/staging:/backup" primary python storage.py verify /backup/point-01
docker compose run --rm --no-deps -v "$PWD/staging:/backup" primary python storage.py restore /backup/point-01 /backup/restore-01
```

Validate the restored copy in a separate project with a fresh data mount and matching identity. Check key count, sample values, counters, TTL deadlines, replica offset convergence and another restart. A standalone snapshot imports under a new identity and omits later WAL writes. Never splice files from different generations. Legacy migration requires a stopped, complete pre-upgrade backup. Roll back using the previous binary and the original compatible directory. Reconcile later writes explicitly.

**Loss and recovery bounds.** An offline backup captures its stop point. Expirations remain absolute. An always acknowledgement follows fdatasync, subject to device guarantees. Everysec can lose writes since the last successful flush, potentially more than one second under stalls. With os, the operating system controls flushing. A timeout can leave an applied write. Missing files, a mismatched pin or a checksum error require investigation. Preserve failed storage before taking action. Whole records removed exactly at a valid tail boundary can escape detection. Recovery timings from synthetic local copies do not establish a recovery SLA.
