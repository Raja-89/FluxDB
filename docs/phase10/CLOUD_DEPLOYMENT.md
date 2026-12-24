# FluxDB portfolio deployment

**Local rehearsal only. No public deployment is authorized.** All commands run from the extracted FluxDB repository. Use a dedicated Linux host with Docker Engine, Compose 2.24.4+ supporting !override and !reset, Bash, util-linux, GNU coreutils, OpenSSL, curl, Node 20+ and Python 3.10+. The Docker daemon is privileged. Limit membership of the docker group. A clean image build needs registry access.

## First rehearsal

Choose a new absolute state directory outside the checkout, with a writable parent. Keep it on encrypted persistent storage. Retain the same FLUX_STATE in each new shell. For a local disposable rehearsal the following example uses an operator-owned directory.

```bash
export FLUX_STATE="$HOME/flux-portfolio-state"
export FLUX_MODE=lite
export DEMO_HTTPS_PORT=9443
bash scripts/cloud.sh init
bash scripts/cloud.sh plan
bash scripts/cloud.sh build
bash scripts/cloud.sh up
bash scripts/cloud.sh check
curl --cacert "$FLUX_STATE/local.crt" https://127.0.0.1:9443/assets/logo.svg
openssl x509 -in "$FLUX_STATE/local.crt" -noout -sha256 -fingerprint
```

On a dedicated rehearsal with no other traffic, run `bash scripts/cloud-smoke.sh` to check bindings, non-root users, TLS, session limits and a bounded workload. Full mode requires the first successful Prometheus scrape.

Open [the loopback demo](https://127.0.0.1:9443) after verifying its self-signed certificate. This certificate lasts 14 days and is for local use only. Run the terminal tutorial and inspect the key explorer. On a remote private rehearsal, forward the loopback port through a trusted operator tunnel. Use `bash scripts/cloud.sh down` to stop without deleting volumes. Use `up` to resume. Run init only once. For full mode select full before init and use a separate state directory and available port. See [the walkthrough](../phase9/DEMO_GUIDE.md) for commands inside the UI. Its separate Phase 9 launcher is unnecessary here.

## Architecture

```text
Browser ── TLS ── nginx ── session adapter ── authenticated API ── primary
                     frontend network      adapter network      │  └─ persistent volume
                                           telemetry network    └─ replica pulls privately (full)
                                             Prometheus ← Grafana queries (full)
```

The adapter serves the HTML, scripts, fonts, SVGs and archived benchmark data baked into the immutable image. The frontend has no npm production build step. The build checks JavaScript syntax and the 324-trial archive, compiles C++20 at O3 and packages the static assets. A random project and release tag separate local images, volumes and role files. The first boot starts the primary privately, records its database UUID and restarts with the identity pinned. An existing unpinned volume fails closed.

- **Lite** runs proxy, adapter, API and primary. The session views, browser simulations and historical charts still work. It omits real replication, Prometheus and Grafana. Use the private check command for health.
- **Full** adds a read-only asynchronous replica, authenticated 10-second Prometheus scrapes and internal Grafana dashboards. A same-host replica cannot survive host loss. Neither monitoring port is published. The UI's replication diagram remains a simulation.

## Approved target only

1. Confirm the exact bill, terms, CPU architecture, account eligibility, address, backup location and requested subdomain. Obtain separate authorization covering provisioning, DNS and external deployment. Use a scoped operator identity with MFA. Never paste private keys or passwords in chat.
2. Install a supported patched Linux distribution and the dependencies above. Use an encrypted persistent boot disk. Default-deny the provider firewall, including IPv6. Keep management on a private channel or restricted bastion. Block direct ingress to 22, 80, 6380, 8080, 8090, 8443, 9090 and 3000. Docker publishing can bypass host firewall rules. Verify the provider rules independently.
3. Transfer the verified source bundle over the approved channel. Rehearse on loopback first. Use the native target architecture. Run all private gates including an offline restore before any public opening.
4. With DNS authorization, point the approved A record to the reserved address. Keep AAAA absent until tested. Use DNS-01 validation through an approved ACME client with scoped credentials outside Docker. No public HTTP listener is required. Copy the PEM chain and corresponding unencrypted server key to fullchain.pem and privkey.pem inside the owner-only state directory. Bind-mounted files must be readable by UID 10001. Give only that UID read access via ACL or use mode 0444 strictly within the mode 0700 parent. Keep the original ACME credentials elsewhere. Test renewal, then install renewed files atomically and recreate the proxy before expiry.
5. Keep the provider firewall closed. Set FLUX_HOST to the verified hostname. Only after explicit approval, export APPROVED_PUBLIC_RELEASE equal to the exact project name in the state's project file. Run `bash scripts/cloud.sh publish` and unset that variable. It checks certificate validity, hostname, trust chain, matching public keys and API readiness. It recreates only the proxy on IPv4 TCP 443 and tests TLS locally. This switch is deliberately separate from up. Plan validates merged YAML only.
6. Permit only TCP 443 through the approved edge. Verify independently from outside with a trusted browser, two fresh sessions and the [deployment checklist](DEPLOYMENT_CHECKLIST.md). If verification fails, revoke ingress, run `bash scripts/cloud.sh close` and investigate. No live URL exists until the external checks succeed.

The host must provide private administration, approved DNS, certificate issuance, renewal, off-host backup delivery, external monitoring and abuse protection. None of those external resources were created locally.
