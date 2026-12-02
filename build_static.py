"""
Bangun aset untuk versi web (GitHub Pages & server lokal) StokPintar Neural.

Aplikasi web berjalan penuh di browser (web/engine.js), jadi file ini menyiapkan:
  - web/demand_xgb.json : model XGBoost peramalan permintaan (pohon-pohon JSON) + kode toko/produk.
                          Dievaluasi di browser secara rekursif -> hasil sama dengan forecasting.py,
                          dan ikut memakai data penjualan baru yang diinput pengguna.
  - web/evaluation.json : evaluasi jujur model peramalan pada holdout kronologis (20% tanggal terakhir):
                          model dilatih ulang HANYA dengan data sebelum cutoff, lalu dibandingkan dengan
                          baseline rata-rata per SKU. Dipakai di menu Riwayat & Tren.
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

from forecasting import DEMAND_FEATURES, generate_forecast, make_demand_training_frame, read_dataset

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

    # 2) evaluasi holdout kronologis (model dilatih ulang tanpa data uji)
    dates = np.sort(df["Date"].unique())
    cutoff = pd.Timestamp(dates[int(len(dates) * 0.8)])
    tr, te = frame["Date"] < cutoff, frame["Date"] >= cutoff
    X, y = frame[DEMAND_FEATURES].astype(float), frame["Units Sold"].astype(float)
    hold = XGBRegressor(**DEMAND_PARAMS).fit(X[tr], y[tr])
    pred = np.maximum(0, hold.predict(X[te]))
    test = frame.loc[te, ["Date", "Store ID", "Product ID", "Units Sold"]].copy()
    test["pred"] = pred
    means = frame.loc[tr].groupby(["Store ID", "Product ID"])["Units Sold"].mean()
    test["base"] = [means[(s, p)] for s, p in zip(test["Store ID"], test["Product ID"])]
    per = {}
    for (st, pr), g in test.groupby(["Store ID", "Product ID"]):
        g = g.sort_values("Date")
        per[f"{st}|{pr}"] = {"start": g["Date"].iloc[0].strftime("%Y-%m-%d"),
                             "actual": g["Units Sold"].astype(int).tolist(),
                             "pred": np.round(g["pred"].to_numpy(), 1).tolist(),
                             "baseline": round(float(g["base"].iloc[0]), 1),
                             "model": metrics(g["Units Sold"], g["pred"]),
                             "base_metrics": metrics(g["Units Sold"], g["base"])}
    evaluation = {"cutoff": cutoff.strftime("%Y-%m-%d"), "train_rows": int(tr.sum()), "test_rows": int(te.sum()),
                  "overall": {"model": metrics(test["Units Sold"], test["pred"]),
                              "baseline": metrics(test["Units Sold"], test["base"])},
                  "per_sku": per}
    (OUT / "evaluation.json").write_text(json.dumps(evaluation, separators=(",", ":")), encoding="utf-8")

    (OUT / "report.json").write_text(json.dumps({"dataset": report["dataset"], "demand_forecast": report["demand_forecast"],
                                                 "reference_forecasts": ref}, ensure_ascii=False, indent=1), encoding="utf-8")
    for old in ("precomputed.json", "paper_xgb.json", "static_api.js"):
        (OUT / old).unlink(missing_ok=True)
    print(f"OK: model peramalan {len(exp['trees'])} pohon (selisih maks {err:.1e}); "
          f"holdout {evaluation['test_rows']} baris, WAPE model {evaluation['overall']['model']['wape']:.2f}% "
          f"vs baseline {evaluation['overall']['baseline']['wape']:.2f}%")


if __name__ == "__main__":
    main()
