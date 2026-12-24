"""Generate a provisionable Grafana dashboard with stable panel and datasource IDs."""
import json
from pathlib import Path

panels = []
ds = {"type": "prometheus", "uid": "flux-prom"}


def panel(title, unit, queries, x, y, width=12, height=8, stat=False, danger=False):
    color = {"mode": "thresholds" if stat or danger else "palette-classic"}
    options = ({"colorMode": "value", "graphMode": "area", "reduceOptions": {"calcs": ["lastNotNull"]}}
               if stat else {"legend": {"showLegend": True, "displayMode": "table", "placement": "bottom",
                                       "calcs": ["lastNotNull", "max"]}, "tooltip": {"mode": "multi"}})
    defaults = {"unit": unit, "color": color, "thresholds": {"mode": "absolute", "steps": [
        {"color": "green", "value": None}, {"color": "red", "value": 0.001 if danger else 1e20}]}}
    if not stat:
        defaults["custom"] = {"lineWidth": 2, "fillOpacity": 12, "drawStyle": "line", "spanNulls": False}
    panels.append({"title": title, "type": "stat" if stat else "timeseries", "id": len(panels)+1,
                   "datasource": ds, "gridPos": {"x": x, "y": y, "w": width, "h": height},
                   "targets": [{"refId": chr(65+i), "expr": q, "legendFormat": label, "datasource": ds}
                               for i, (label, q) in enumerate(queries.items())],
                   "fieldConfig": {"defaults": defaults, "overrides": []}, "options": options})


for i,(title, unit, query) in enumerate([
        ("Unreachable targets", "short", '1-up{job="fluxdb"}'), ("Live keys", "short","fluxdb_keys"),
        ("Uptime", "s","fluxdb_uptime_seconds"), ("Primary RSS","bytes","fluxdb_rss_bytes")]):
    panel(title, unit, {title: query}, i*6, 0, 6, 4, True, i==0)
rate = lambda key: f"rate(fluxdb_{key}[2m])"
charts = [
    ("Throughput", "ops", {"Commands": rate("commands"), "GET": rate("get_total"), "SET": rate("set_total")}),
    ("Server execution time", "s", {f"P{q}": f"histogram_quantile({q/100}, sum by(le) (rate(fluxdb_request_duration_seconds_bucket[2m])))" for q in [50,95,99]}),
    ("Memory budget", "bytes", {"Logical":"fluxdb_bytes","Limit":"fluxdb_limit","Resident":"fluxdb_rss_bytes"}),
    ("Connections", "short", {"Active":"fluxdb_clients","Rejected in 2m":"increase(fluxdb_rejected_total[2m])","Expired in 2m":"increase(fluxdb_timeouts_total[2m])"}),
    ("Cache hit ratio", "percentunit", {"Hits": rate("hits")+"/clamp_min("+rate("hits")+"+"+rate("misses")+",0.000001)"}),
    ("Expiration and eviction", "ops", {"Expired":rate("expired_total"),"Evicted":rate("evictions")}),
    ("Persistence footprint", "bytes", {"WAL":"fluxdb_wal_bytes","Snapshot":"fluxdb_snap_bytes"}),
    ("Checkpoint and flush duration", "µs", {"Latest snapshot":"fluxdb_snapshot_us","Mean sync":rate("sync_us_total")+"/clamp_min("+rate("sync_total")+",0.000001)"}),
    ("Replica freshness", "ms", {"Heartbeat age":"fluxdb_replica_age_ms >= 0"}),
    ("Replication progress", "short", {"Revisions behind":"fluxdb_replica_lag >= 0","Disconnected":"1-fluxdb_replica_connected"}),
    ("Errors", "ops", {"Native":rate("failed_total"),"Gateway":rate("gateway_errors_total"),"WAL":rate("sync_failures_total"),"Snapshot":rate("snapshot_failures_total")}),
    ("Worker activity", "short", {"Active handlers":"fluxdb_workers_busy","Buffered clients":"fluxdb_pending_clients"}),
    ("Storage headroom", "bytes", {"Available":"fluxdb_disk_available_bytes","Capacity":"fluxdb_disk_capacity_bytes"}),
    ("WAL write rate", "Bps", {"Appended":rate("wal_written_bytes_total")})]
for i, (name, unit, queries) in enumerate(charts):
    panel(name, unit, queries, (i%2)*12, 4+i//2*8)
dashboard = {"uid":"fluxdb-ops","title":"FluxDB · Operations","schemaVersion":39,"version":1,
             "timezone":"browser","editable":False,"refresh":"10s","time":{"from":"now-1h","to":"now"},
             "tags":["fluxdb","reliability"],"panels":panels}
(Path(__file__).resolve().parents[1]/"deploy/dashboards/flux.json").write_text(json.dumps(dashboard,indent=2)+"\n")
