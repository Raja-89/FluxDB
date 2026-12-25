# Choose the deployment boundary

**Status: local rehearsal completed.** There is no verified public endpoint. All examples start privately. Use synthetic data.

- **Browser demonstration** — [Phase 9 guide](docs/phase9/DEMO_GUIDE.md). Run `bash scripts/playground.sh up` for loopback HTTPS on 8443. Stop with `bash scripts/playground.sh down`.
- **Operator development** — [README](README.md#private-http-gateway). The base Compose project exposes a private loopback HTTP gateway. Never expose the development override or the native port.
- **Target rehearsal** — [Phase 10 guide](docs/phase10/CLOUD_DEPLOYMENT.md). Use a dedicated state directory outside source. Lite runs nginx, adapter, API and primary. Full adds the asynchronous replica, Prometheus and Grafana. Keep available memory above the [measured planning floor](docs/phase10/RESOURCE_REQUIREMENTS.md).

The summary below is for a fresh disposable project. Use a private writable parent and an unused port. Build needs Node, OpenSSL, Docker with Compose 2.24.4+, Bash, curl, util-linux, GNU tools and Python 3.10+.

```sh
export FLUX_STATE="$(mktemp -d)/portfolio"
export FLUX_MODE=lite DEMO_HTTPS_PORT=9443
bash scripts/cloud.sh init
bash scripts/cloud.sh plan
bash scripts/cloud.sh build
bash scripts/cloud.sh up
bash scripts/cloud.sh check
bash scripts/cloud-smoke.sh
bash scripts/cloud.sh down
```

For persistent staging use a durable encrypted state location. Retain the state path, pinned identity and matching source. Down preserves the volume. For an upgrade, close admission, create a [verified backup](docs/phase10/BACKUP_RESTORE.md), retain the previous image and rehearse [rollback](docs/phase10/ROLLBACK.md). The [security checklist](docs/phase10/SECURITY_CHECKLIST.md) and [deployment gates](docs/phase10/DEPLOYMENT_CHECKLIST.md) precede any network change. Only the proposed HTTPS proxy belongs on a public interface. Private roles, telemetry and replication stay isolated.
