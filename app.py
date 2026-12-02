from __future__ import annotations

from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse, parse_qs
import csv
import io
import json
import mimetypes
import traceback

import joblib
import numpy as np
import pandas as pd

from forecasting import read_dataset, generate_forecast
from stock_physics import InventoryEstimator

ROOT = Path(__file__).resolve().parent
DATA_PATH = ROOT / "data" / "retail_store_inventory.csv"
MODEL_DIR = ROOT / "models"
STATIC_DIR = ROOT / "static"
# Tampilan web (index.html + static/ + web/ + data/) sama persis dengan versi GitHub Pages:
# semua perhitungan UI berjalan di browser (web/engine.js). Endpoint /api/ tetap tersedia untuk integrasi.
PUBLIC_DIRS = ("static", "web", "data")


def public_file(path: str):
    """Kembalikan file publik yang aman untuk URL path, atau None."""
    if path in ("/", "/index.html"):
        return ROOT / "index.html"
    if path.startswith("/assets/"):
        path = "/static/" + path.removeprefix("/assets/")
    parts = path.strip("/").split("/", 1)
    if len(parts) == 2 and parts[0] in PUBLIC_DIRS:
        base = (ROOT / parts[0]).resolve()
        candidate = (base / parts[1]).resolve()
        if candidate.is_relative_to(base) and candidate.is_file():
            return candidate
    return None


def load_app_assets():
    if not (MODEL_DIR / "model_report.json").exists():
        from train_models import train_all
        train_all()
    df = read_dataset(DATA_PATH)
    demand = joblib.load(MODEL_DIR / "demand_xgboost.joblib")
    paper = joblib.load(MODEL_DIR / "paper_xgboost.joblib")
    report = json.loads((MODEL_DIR / "model_report.json").read_text(encoding="utf-8"))
    return df, demand, paper, report


DF, DEMAND_ASSET, PAPER_ASSET, REPORT = load_app_assets()
DEMAND_MODEL = DEMAND_ASSET["model"]
PAPER_MODEL = PAPER_ASSET["model"]


def json_safe(value):
    if isinstance(value, dict):
        return {str(k): json_safe(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [json_safe(v) for v in value]
    if isinstance(value, (np.integer,)):
        return int(value)
    if isinstance(value, (np.floating,)):
        return float(value) if np.isfinite(value) else None
    if isinstance(value, (np.bool_,)):
        return bool(value)
    if isinstance(value, (pd.Timestamp,)):
        return value.strftime("%Y-%m-%d")
    if pd.isna(value):
        return None
    return value


def send_json(handler, payload, status=200):
    body = json.dumps(json_safe(payload), ensure_ascii=False).encode("utf-8")
    handler.send_response(status)
    handler.send_header("Content-Type", "application/json; charset=utf-8")
    handler.send_header("Content-Length", str(len(body)))
    handler.send_header("Cache-Control", "no-store")
    handler.end_headers()
    handler.wfile.write(body)


def query_value(q, key, default=None):
    return q.get(key, [default])[0]


def selected_frame(q):
    d = DF
    store = query_value(q, "store")
    product = query_value(q, "product")
    if store and store != "all":
        d = d[d["Store ID"] == store]
    if product and product != "all":
        d = d[d["Product ID"] == product]
    return d, store, product


def metadata():
    return {
        "dataset": REPORT["dataset"],
        "stores": sorted(DF["Store ID"].unique().tolist()),
        "products": sorted(DF["Product ID"].unique().tolist()),
        "categories": sorted(DF["Category"].unique().tolist()),
        "regions": sorted(DF["Region"].unique().tolist()),
        "weather": sorted(DF["Weather Condition"].unique().tolist()),
        "average_daily_units_sold": round(float(DF["Units Sold"].mean()), 2),
        "average_inventory": round(float(DF["Inventory Level"].mean()), 2),
        "total_units_sold": int(DF["Units Sold"].sum()),
        "demand_metrics": REPORT["demand_forecast"],
    }


def overview(q):
    d, store, product = selected_frame(q)
    days = int(query_value(q, "days", "90"))
    days = max(7, min(days, 731))
    d = d.sort_values("Date")
    sku = d
    if store in (None, "all"):
        sku = sku[sku["Store ID"] == sorted(DF["Store ID"].unique())[0]]
    if product in (None, "all"):
        product_choice = sorted(DF["Product ID"].unique())[0]
        sku = sku[sku["Product ID"] == product_choice]
    chart_df = sku.tail(days)
    top_products = (DF.groupby("Product ID", as_index=False)["Units Sold"].sum()
                    .sort_values("Units Sold", ascending=False).head(6))
    top_stores = (DF.groupby("Store ID", as_index=False)["Units Sold"].sum()
                  .sort_values("Units Sold", ascending=False))
    return {
        "kpis": {
            "records": int(len(DF)),
            "stores": int(DF["Store ID"].nunique()),
            "products": int(DF["Product ID"].nunique()),
            "units_sold": int(DF["Units Sold"].sum()),
            "avg_daily_sales": round(float(DF["Units Sold"].mean()), 1),
            "avg_inventory": round(float(DF["Inventory Level"].mean()), 1),
        },
        "chart": [{
            "date": row["Date"].strftime("%Y-%m-%d"),
            "sales": int(row["Units Sold"]),
            "inventory": int(row["Inventory Level"]),
        } for _, row in chart_df.iterrows()],
        "top_products": [{"name": r["Product ID"], "value": int(r["Units Sold"])} for _, r in top_products.iterrows()],
        "stores": [{"name": r["Store ID"], "value": int(r["Units Sold"])} for _, r in top_stores.iterrows()],
        "selection": {"store": store or "all", "product": product or "all", "days": days},
    }


def get_forecast(q):
    store = query_value(q, "store", "S001")
    product = query_value(q, "product", "P0009")
    horizon = int(query_value(q, "horizon", "30"))
    horizon = max(7, min(horizon, 90))
    return generate_forecast(
        DF, DEMAND_MODEL, store, product,
        DEMAND_ASSET["store_codes"], DEMAND_ASSET["product_codes"],
        horizon, DEMAND_ASSET["residual_rmse"],
    )


def planner(q):
    forecast = get_forecast(q)
    lead_time = max(1, min(int(query_value(q, "lead_time", "7")), 60))
    review_period = max(1, min(int(query_value(q, "review_period", "7")), 60))
    service = query_value(q, "service", "95")
    z_values = {"90": 1.282, "95": 1.645, "98": 2.054, "99": 2.326}
    z = z_values.get(service, 1.645)
    sku = DF[(DF["Store ID"] == forecast["store_id"]) & (DF["Product ID"] == forecast["product_id"])].sort_values("Date")
    latest = sku.iloc[-1]
    current_stock = float(query_value(q, "current_stock", str(int(latest["Inventory Level"]))))
    inbound = float(query_value(q, "inbound", str(int(latest["Units Ordered"]))))
    mean_demand = forecast["average_daily_demand"]
    residual_rmse = float(DEMAND_ASSET["residual_rmse"])
    safety_stock = z * residual_rmse * np.sqrt(lead_time)
    reorder_point = mean_demand * lead_time + safety_stock
    target_stock = mean_demand * (lead_time + review_period) + safety_stock
    available = current_stock + inbound
    order_qty = max(0, int(np.ceil(target_stock - available)))
    status = "REORDER" if available <= reorder_point else ("WATCH" if available <= target_stock else "HEALTHY")
    return {
        "store_id": forecast["store_id"], "product_id": forecast["product_id"],
        "as_of": forecast["as_of"], "current_stock": round(current_stock, 1),
        "inbound": round(inbound, 1), "available": round(available, 1),
        "mean_daily_demand": round(mean_demand, 2), "lead_time": lead_time,
        "review_period": review_period, "service_level": service,
        "safety_stock": round(float(safety_stock), 1),
        "reorder_point": round(float(reorder_point), 1),
        "target_stock": round(float(target_stock), 1),
        "recommended_order": order_qty, "status": status,
        "forecast_total": forecast["total_demand"],
        "note": "Stok awal dan inbound default berasal dari snapshot dataset terakhir (2024-01-01). Ganti nilainya dengan stok aktual sebelum mengambil keputusan.",
    }


def table_data(q):
    d, store, product = selected_frame(q)
    term = (query_value(q, "search", "") or "").strip().lower()
    if term:
        mask = d.astype(str).apply(lambda col: col.str.lower().str.contains(term, na=False)).any(axis=1)
        d = d[mask]
    page = max(1, int(query_value(q, "page", "1")))
    page_size = max(10, min(int(query_value(q, "page_size", "15")), 100))
    d = d.sort_values("Date", ascending=False)
    total = len(d)
    chunk = d.iloc[(page - 1) * page_size: page * page_size]
    columns = ["Date", "Store ID", "Product ID", "Category", "Inventory Level", "Units Sold", "Units Ordered", "Price", "Discount", "Holiday/Promotion", "Seasonality"]
    rows = []
    for _, r in chunk[columns].iterrows():
        rows.append({"Date": r["Date"].strftime("%Y-%m-%d"), **{c: json_safe(r[c]) for c in columns[1:]}})
    return {"columns": columns, "rows": rows, "total": int(total), "page": page, "page_size": page_size, "pages": max(1, int(np.ceil(total / page_size)))}


class StokPintarHandler(BaseHTTPRequestHandler):
    server_version = "StokPintar/1.0"

    def log_message(self, format, *args):
        print(f"[{self.log_date_time_string()}] {format % args}")

    def do_HEAD(self):
        parsed = urlparse(self.path)
        candidate = public_file(parsed.path)
        if candidate is None:
            self.send_error(404)
            return
        mime = mimetypes.guess_type(str(candidate))[0] or "application/octet-stream"
        if candidate.suffix == ".js":
            mime = "application/javascript"
        self.send_response(200)
        self.send_header("Content-Type", f"{mime}; charset=utf-8" if mime.startswith("text/") or "javascript" in mime else mime)
        self.send_header("Content-Length", str(candidate.stat().st_size))
        self.end_headers()

    def do_GET(self):
        parsed = urlparse(self.path)
        path = parsed.path
        q = parse_qs(parsed.query)
        try:
            if not path.startswith("/api/"):
                candidate = public_file(path)
                if candidate is None:
                    return send_json(self, {"error": "File tidak ditemukan"}, 404)
                return self.serve_file(candidate)
            if path == "/api/health":
                return send_json(self, {"ok": True, "dataset_rows": len(DF)})
            if path == "/api/meta":
                return send_json(self, metadata())
            if path == "/api/overview":
                return send_json(self, overview(q))
            if path == "/api/snapshot":
                store = query_value(q, "store", "S001")
                product = query_value(q, "product", "P0009")
                sku = DF[(DF["Store ID"] == store) & (DF["Product ID"] == product)].sort_values("Date")
                if sku.empty:
                    return send_json(self, {"error": "SKU tidak ditemukan"}, 404)
                row = sku.iloc[-1]
                return send_json(self, {"date": row["Date"].strftime("%Y-%m-%d"), "inventory": int(row["Inventory Level"]), "units_ordered": int(row["Units Ordered"])})
            if path == "/api/forecast":
                return send_json(self, get_forecast(q))
            if path == "/api/planner":
                return send_json(self, planner(q))
            if path == "/api/benchmark":
                return send_json(self, REPORT["paper_benchmark"])
            if path == "/api/data":
                return send_json(self, table_data(q))
            if path == "/api/export.csv":
                return self.export_csv(q)
            if path == "/api/estimate-stock":
                season = int(query_value(q, "season", "1"))
                promo = int(query_value(q, "promo", "0"))
                units_sold = float(query_value(q, "units_sold", "100"))
                if season not in [1, 2, 3, 4] or promo not in [0, 1] or units_sold < 0:
                    return send_json(self, {"error": "Input tidak valid."}, 400)
                if query_value(q, "model", "xgboost") == "robust" and "robust_model" in REPORT["paper_benchmark"]:
                    rm = REPORT["paper_benchmark"]["robust_model"]
                    est = InventoryEstimator()
                    est.lo, est.hi = rm["lo"], rm["hi"]
                    estimate = float(est.predict([units_sold])[0])
                    return send_json(self, {"estimated_inventory": round(estimate, 2), "model": "StokPintar Robust", "scope": "Research subset S001/P0009"})
                features = PAPER_ASSET["features"]
                estimate = float(PAPER_MODEL.predict(pd.DataFrame([{
                    "season_code": season,
                    "Holiday/Promotion": promo,
                    "Units Sold": units_sold,
                }], columns=features))[0])
                return send_json(self, {"estimated_inventory": round(estimate, 2), "model": "XGBoost", "scope": "Research subset S001/P0009"})
            return send_json(self, {"error": "Endpoint tidak ditemukan."}, 404)
        except Exception as exc:
            traceback.print_exc()
            return send_json(self, {"error": str(exc)}, 500)

    def serve_file(self, path: Path):
        if not path.exists() or not path.is_file():
            return send_json(self, {"error": "File tidak ditemukan"}, 404)
        body = path.read_bytes()
        mime = mimetypes.guess_type(str(path))[0] or "application/octet-stream"
        if path.suffix == ".js":
            mime = "application/javascript"
        self.send_response(200)
        self.send_header("Content-Type", f"{mime}; charset=utf-8" if mime.startswith("text/") or "javascript" in mime else mime)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        self.wfile.write(body)

    def export_csv(self, q):
        d, store, product = selected_frame(q)
        if store in (None, "all") and product in (None, "all"):
            # Full raw source export is intentionally available.
            pass
        buf = io.StringIO()
        d.to_csv(buf, index=False)
        body = buf.getvalue().encode("utf-8-sig")
        self.send_response(200)
        self.send_header("Content-Type", "text/csv; charset=utf-8")
        self.send_header("Content-Disposition", "attachment; filename=stokpintar_filtered_dataset.csv")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


def main():
    import os
    # Di laptop: 127.0.0.1:5000. Di hosting (Render): HOST=0.0.0.0 dan PORT dari server.
    host = os.environ.get("HOST", "127.0.0.1")
    port = int(os.environ.get("PORT", "5000"))
    server = ThreadingHTTPServer((host, port), StokPintarHandler)
    print("\nStokPintar Neural is running")
    print(f"Open: http://{host}:{port}", flush=True)
    print("Press Ctrl+C to stop.\n")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nServer stopped.")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
