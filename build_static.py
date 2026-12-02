"""
Bangun versi statis (GitHub Pages) dari StokPintar Neural.

Server Python tidak tersedia di GitHub Pages, jadi:
  - Prediksi permintaan XGBoost (rekursif, 90 hari) untuk SEMUA 100 kombinasi toko x produk
    dihitung di sini dan disimpan ke web/precomputed.json (prediksi horizon 7-89 hari
    = potongan awal prediksi 90 hari, karena modelnya rekursif & deterministik).
  - Model XGBoost estimasi stok (penelitian S001/P0009) diekspor sebagai pohon-pohon JSON
    ke web/paper_xgb.json, lalu dievaluasi di browser -> hasil identik dengan model aslinya.
  - Hal lain (overview, planner, data explorer, export) dihitung di browser dari data CSV.

Jalankan ulang setelah `python train_models.py` atau setelah mengubah static/index.html:
    python build_static.py
"""
import json
from pathlib import Path

import joblib
import numpy as np
import pandas as pd

from forecasting import read_dataset, generate_forecast

ROOT = Path(__file__).resolve().parent
OUT = ROOT / "web"
OUT.mkdir(exist_ok=True)


def export_xgb(model, features):
    booster = model.get_booster()
    cfg = json.loads(booster.save_config())
    base = cfg["learner"]["learner_model_param"]["base_score"]
    base = float(str(base).strip("[]"))
    trees = [json.loads(t) for t in booster.get_dump(dump_format="json")]

    def compact(node):
        if "leaf" in node:
            return {"l": node["leaf"]}
        kids = {c["nodeid"]: compact(c) for c in node["children"]}
        return {"f": features.index(node["split"]) if node["split"] in features else int(node["split"][1:]),
                "t": node["split_condition"], "y": kids[node["yes"]], "n": kids[node["no"]],
                "m": node["missing"] == node["yes"]}
    return {"features": features, "base_score": base, "trees": [compact(t) for t in trees]}


def eval_tree(node, x):
    while "l" not in node:
        v = x[node["f"]]
        node = node["y"] if (np.isnan(v) and node["m"]) or np.float32(v) < np.float32(node["t"]) else node["n"]
    return node["l"]


def main():
    df = read_dataset(ROOT / "data" / "retail_store_inventory.csv")
    demand = joblib.load(ROOT / "models" / "demand_xgboost.joblib")
    paper = joblib.load(ROOT / "models" / "paper_xgboost.joblib")
    report = json.loads((ROOT / "models" / "model_report.json").read_text(encoding="utf-8"))

    forecasts = {}
    for (st, pr), _ in df.groupby(["Store ID", "Product ID"]):
        f = generate_forecast(df, demand["model"], st, pr, demand["store_codes"], demand["product_codes"],
                              90, demand["residual_rmse"])
        forecasts[f"{st}|{pr}"] = {"as_of": f["as_of"], "predictions": f["predictions"]}
    pre = {"report": report, "residual_rmse": float(demand["residual_rmse"]), "forecasts": forecasts}
    (OUT / "precomputed.json").write_text(json.dumps(pre, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")

    exp = export_xgb(paper["model"], list(paper["features"]))
    # verifikasi: evaluasi pohon hasil ekspor harus sama dengan model.predict
    grid = pd.DataFrame([{"season_code": s, "Holiday/Promotion": p, "Units Sold": u}
                         for s in (1, 2, 3, 4) for p in (0, 1) for u in np.arange(0, 601, 0.5)], columns=paper["features"])
    ref = paper["model"].predict(grid)
    mine = np.array([exp["base_score"] + sum(eval_tree(t, row) for t in exp["trees"]) for row in grid.to_numpy(float)])
    err = float(np.max(np.abs(ref - mine)))
    assert err < 1e-3, f"ekspor XGBoost tidak cocok (selisih {err})"
    (OUT / "paper_xgb.json").write_text(json.dumps(exp, separators=(",", ":")), encoding="utf-8")
    build_index()
    print(f"OK: {len(forecasts)} prediksi SKU, {len(exp['trees'])} pohon XGBoost (selisih maks {err:.2e})")


def build_index():
    """index.html (GitHub Pages) = static/index.html dengan path relatif + web/static_api.js."""
    s = (ROOT / "static" / "index.html").read_text(encoding="utf-8")
    for old, new in [('<link rel="stylesheet" href="/assets/styles.css">', '<link rel="stylesheet" href="static/styles.css">'),
                     ('<script src="/assets/app.js"></script>', '<script src="web/static_api.js"></script>\n<script src="static/app.js"></script>'),
                     ('href="/api/export.csv"', 'href="api/export.csv"')]:
        assert s.count(old) == 1, old
        s = s.replace(old, new)
    s = s.replace("<head>", "<head>\n  <!-- Versi GitHub Pages: dibuat otomatis oleh build_static.py dari static/index.html. -->", 1)
    (ROOT / "index.html").write_text(s, encoding="utf-8")


if __name__ == "__main__":
    main()
