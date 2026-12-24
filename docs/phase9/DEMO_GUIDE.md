# Run the FluxDB playground

Use a trusted Linux workstation with Docker Engine, Compose 2.24.4 or newer, Python 3.10+, OpenSSL and a modern browser. A first build needs access to the pinned container images. From the extracted FluxDB directory run

```sh
bash scripts/playground.sh up
```

Open [the loopback site](https://127.0.0.1:8443). If the port is busy, start with `DEMO_HTTPS_PORT=9443 bash scripts/playground.sh up` and open the printed URL. Check the local self-signed certificate's SHA-256 fingerprint against the terminal before proceeding. The certificate lasts 30 days. A browser that enforces HSTS may require an explicitly trusted local certificate. Never disable TLS verification globally.

The helper uses the Compose project fluxplay9, image fluxdb:playground9 and private directory `secrets/phase9`. It keeps the ordinary gateway project separate. Only the proxy publishes a host port. For identity pinning after initialization, get the demo primary's db_id with `docker exec fluxplay9-primary-1 python flux.py INFO`, record it outside the volume and set PLAYGROUND_DB_ID on subsequent starts. Use only synthetic values.

## Five-minute walkthrough

1. Run PING in the landing preview. Open Playground and run the five tutorial steps. Up and down recall history. Tab completes an unambiguous verb or key. HELP and CLEAR are local.
2. In Key explorer, create city with value New Delhi and a 30-second lifetime. Try GET city and TTL city. Edit the value, search for it and select the name to see its bytes and shard. Refresh after a change in another tab.
3. Choose Shards and insert a sample. The highlighted shard comes from the primary. Remove it and check Activity for the last observed round trip.
4. Choose Architecture. Step through GET, checkpoint recovery and replica lag. Pause the simulated pull, write twice, resume and catch up. The controls never change a running replica.
5. In Benchmarks choose Offered rate and P99. Inspect 90,000 operations/s, then switch to P99.9. Download the sanitized data for the individual trials.
6. Reset retires the current namespace. It keeps the original quota and deadline. Reload after the 10-minute session expires. A new private browser context starts independently.

## Stop

```sh
bash scripts/playground.sh down
```

This preserves the volume and credentials. Do not reuse the demo volume for real data. On certificate expiry, stop the project, move the old demo.crt and demo.key together to a private backup outside the checkout and start again. Keep the bearer files private.
