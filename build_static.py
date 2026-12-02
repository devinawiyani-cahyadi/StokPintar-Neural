"""
Bangun aset untuk versi web (GitHub Pages & server lokal) StokPintar Neural.

Aplikasi web berjalan penuh di browser (web/engine.js), jadi file ini menyiapkan:
  - web/demand_xgb.json : model XGBoost peramalan permintaan (pohon-pohon JSON) + kode toko/produk.
                          Dievaluasi di browser secara rekursif -> hasil sama dengan forecasting.py,
                          dan ikut memakai data penjualan baru yang diinput pengguna.
  - web/evaluation.json : evaluasi Estimasi AI stok (StokPintar Robust, stock_physics.py) vs regresi linear
                          (metode jurnal Gagah & Nuryana 2026) dengan protokol jurnal: split acak 80:20,
                          random_state=42, per toko x produk. Dipakai di menu Riwayat & Tren.
  - web/report.json     : ringkasan dataset & metrik dari models/model_report.json.

Jalankan ulang setelah `python train_models.py`:
    python build_static.py
"""
import json
from pathlib import Path

import joblib
import numpy as np
import pandas as pd
from xgboost import XGBRegressor

from sklearn.linear_model import LinearRegression
from sklearn.model_selection import train_test_split

from forecasting import DEMAND_FEATURES, generate_forecast, make_demand_training_frame, read_dataset
from stock_physics import InventoryEstimator

ROOT = Path(__file__).resolve().parent
OUT = ROOT / "web"
OUT.mkdir(exist_ok=True)
DEMAND_PARAMS = dict(n_estimators=180, max_depth=4, learning_rate=0.04, subsample=0.85, colsample_bytree=0.85,
                     reg_lambda=8, min_child_weight=5, random_state=42, n_jobs=4)


def export_xgb(model, features):
    booster = model.get_booster()
    cfg = json.loads(booster.save_config())
    base = float(str(cfg["learner"]["learner_model_param"]["base_score"]).strip("[]"))

    def compact(node):
        if "leaf" in node:
            return {"l": node["leaf"]}
        kids = {c["nodeid"]: compact(c) for c in node["children"]}
        return {"f": features.index(node["split"]), "t": node["split_condition"],
                "y": kids[node["yes"]], "n": kids[node["no"]], "m": node["missing"] == node["yes"]}
    return {"features": features, "base_score": base,
            "trees": [compact(json.loads(t)) for t in booster.get_dump(dump_format="json")]}


def eval_tree(node, x):
    while "l" not in node:
        v = x[node["f"]]
        node = node["y"] if (np.isnan(v) and node["m"]) or np.float32(v) < np.float32(node["t"]) else node["n"]
    return node["l"]


def predict_export(exp, X):
    return np.array([exp["base_score"] + sum(eval_tree(t, row) for t in exp["trees"]) for row in X])


def metrics(y, p):
    y, p = np.asarray(y, float), np.asarray(p, float)
    mae = float(np.mean(np.abs(y - p)))
    ss = ((y - y.mean()) ** 2).sum()
    return {"mae": mae, "rmse": float(np.sqrt(np.mean((y - p) ** 2))),
            "wape": float(np.abs(y - p).sum() / max(np.abs(y).sum(), 1e-9) * 100),
            "r2": float(1 - ((y - p) ** 2).sum() / ss) if ss > 0 else None}


def stock_metrics(y, p):
    y, p = np.asarray(y, float), np.asarray(p, float)
    return {"mape": float(np.mean(np.abs((y - p) / y)) * 100), "mad": float(np.mean(np.abs(y - p))),
            "mse": float(np.mean((y - p) ** 2)), "r2": float(1 - ((y - p) ** 2).sum() / ((y - y.mean()) ** 2).sum())}


def stamp_version():
    """Ganti ?v=... di index.html dengan sidik isi file, supaya browser selalu memuat versi terbaru."""
    import hashlib, re
    h = hashlib.sha1()
    for f in ["static/app.js", "static/styles.css", "web/engine.js", "web/demand_xgb.json", "web/evaluation.json", "web/report.json"]:
        h.update((ROOT / f).read_bytes())
    ver = h.hexdigest()[:10]
    idx = ROOT / "index.html"
    idx.write_text(re.sub(r"\?v=[0-9a-zA-Z]+", f"?v={ver}", idx.read_text(encoding="utf-8")), encoding="utf-8")
    return ver


def main():
    df = read_dataset(ROOT / "data" / "retail_store_inventory.csv")
    demand = joblib.load(ROOT / "models" / "demand_xgboost.joblib")
    report = json.loads((ROOT / "models" / "model_report.json").read_text(encoding="utf-8"))

    # 1) model peramalan -> JSON, diverifikasi terhadap model aslinya
    exp = export_xgb(demand["model"], list(DEMAND_FEATURES))
    exp.update(store_codes=demand["store_codes"], product_codes=demand["product_codes"],
               residual_rmse=float(demand["residual_rmse"]))
    frame = make_demand_training_frame(df, demand["store_codes"], demand["product_codes"])
    sample = frame.sample(400, random_state=0)[DEMAND_FEATURES].astype(float)
    err = float(np.max(np.abs(demand["model"].predict(sample) - predict_export(exp, sample.to_numpy()))))
    assert err < 1e-2, f"ekspor model peramalan tidak cocok (selisih {err})"
    (OUT / "demand_xgb.json").write_text(json.dumps(exp, separators=(",", ":")), encoding="utf-8")

    # contoh hasil rekursif Python untuk pengujian kecocokan dengan engine.js
    ref = {}
    for st, pr in [("S001", "P0009"), ("S003", "P0015"), ("S005", "P0020")]:
        f = generate_forecast(df, demand["model"], st, pr, demand["store_codes"], demand["product_codes"], 30, demand["residual_rmse"])
        ref[f"{st}|{pr}"] = [p["demand"] for p in f["predictions"]]

    # 2) evaluasi Estimasi AI stok vs regresi linear (protokol jurnal), untuk tiap toko x produk
    season = {"Spring": 1, "Summer": 2, "Autumn": 3, "Winter": 4}
    feats = ["season_code", "Holiday/Promotion", "Units Sold"]
    per, wins, mean_ai, mean_lr = {}, {k: 0 for k in ("mape", "mad", "mse", "r2")}, [], []
    for (st, pr), g in df.groupby(["Store ID", "Product ID"]):
        g = g.sort_values("Date").reset_index(drop=True)
        g["season_code"] = g["Seasonality"].map(season)
        tr, te = train_test_split(np.arange(len(g)), test_size=0.2, random_state=42)
        te = np.sort(te)
        y = g["Inventory Level"].to_numpy(float)
        ai = InventoryEstimator().fit(g["Units Sold"].to_numpy(float)[tr], y[tr]).predict(g["Units Sold"].to_numpy(float)[te])
        lr = LinearRegression().fit(g.loc[tr, feats], y[tr]).predict(g.loc[te, feats])
        m_ai, m_lr = stock_metrics(y[te], ai), stock_metrics(y[te], lr)
        for k in wins:
            wins[k] += int(m_ai[k] > m_lr[k] if k == "r2" else m_ai[k] < m_lr[k])
        mean_ai.append(m_ai); mean_lr.append(m_lr)
        per[f"{st}|{pr}"] = {"dates": g.loc[te, "Date"].dt.strftime("%Y-%m-%d").tolist(), "actual": y[te].astype(int).tolist(),
                             "ai": np.round(ai, 1).tolist(), "lr": np.round(lr, 1).tolist(), "m_ai": m_ai, "m_lr": m_lr}
    avg = lambda rows: {k: float(np.mean([r[k] for r in rows])) for k in rows[0]}
    evaluation = {"protocol": "split acak 80:20, random_state=42 (sama dengan jurnal)", "skus": len(per),
                  "overall": {"ai": avg(mean_ai), "lr": avg(mean_lr), "wins": wins}, "per_sku": per}
    (OUT / "evaluation.json").write_text(json.dumps(evaluation, separators=(",", ":")), encoding="utf-8")
    p9 = per["S001|P0009"]
    assert abs(p9["m_lr"]["mape"] - 34.67) < 0.01, "reproduksi jurnal tidak cocok"

    (OUT / "report.json").write_text(json.dumps({"dataset": report["dataset"], "demand_forecast": report["demand_forecast"],
                                                 "reference_forecasts": ref}, ensure_ascii=False, indent=1), encoding="utf-8")
    for old in ("precomputed.json", "paper_xgb.json", "static_api.js"):
        (OUT / old).unlink(missing_ok=True)
    print("versi web:", stamp_version())
    print(f"OK: model peramalan {len(exp['trees'])} pohon (selisih maks {err:.1e}); S001/P0009 Estimasi AI "
          f"MAPE {p9['m_ai']['mape']:.2f}% MAD {p9['m_ai']['mad']:.2f} vs regresi linear MAPE {p9['m_lr']['mape']:.2f}% "
          f"MAD {p9['m_lr']['mad']:.2f}; menang di {evaluation['overall']['wins']} dari {len(per)} SKU")


if __name__ == "__main__":
    main()
