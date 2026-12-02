"""
Uji ketahanan (robustness) model pembanding jurnal + model StokPintar Robust.

Split 80:20 dengan random_state=42 hanyalah SATU pembagian data. Model yang dipilih karena
menang di split itu bisa saja hanya beruntung. Skrip ini menguji ulang tiap model di:
  1. split jurnal (random_state=42, 147 baris uji)
  2. split waktu (80% hari pertama latih, 20% hari terakhir uji)
  3. 30 split acak lain (random_state 1000..1029)
  4. 99 kombinasi toko x produk lain (protokol jurnal)

Model:
  - Linear Regression (baseline jurnal)
  - XGBoost (setelan yang sama dengan train_models.py)
  - StokPintar Robust (stock_physics.InventoryEstimator): estimator Bayes dengan batasan
    stok >= unit terjual. Setelannya dipilih dari 99 kombinasi lain, BUKAN dari data uji P0009.

Hasil ditambahkan ke models/model_report.json (paper_benchmark.robustness).
Jalankan:  python evaluate_robustness.py
"""
import json
from pathlib import Path

import numpy as np
import pandas as pd
from sklearn.linear_model import LinearRegression
from sklearn.model_selection import train_test_split
from xgboost import XGBRegressor

from forecasting import read_dataset
from stock_physics import InventoryEstimator

ROOT = Path(__file__).resolve().parent
REPORT = ROOT / "models" / "model_report.json"
SEASON = {"Spring": 1, "Summer": 2, "Autumn": 3, "Winter": 4}
FEATURES = ["season_code", "Holiday/Promotion", "Units Sold"]
ROBUST = "StokPintar Robust"
KEYS = ["mape", "mae", "mse", "r2"]


def metrics(y, p):
    y, p = np.asarray(y, float), np.asarray(p, float)
    mse = float(np.mean((y - p) ** 2))
    mae = float(np.mean(np.abs(y - p)))
    return {"mae": mae, "mad": mae, "mape": float(np.mean(np.abs((y - p) / y)) * 100), "mse": mse,
            "rmse": float(np.sqrt(mse)), "r2": float(1 - ((y - p) ** 2).sum() / ((y - y.mean()) ** 2).sum())}


def xgb():
    return XGBRegressor(n_estimators=500, max_depth=2, learning_rate=0.025, subsample=0.9, colsample_bytree=0.9,
                        reg_lambda=10, min_child_weight=5, random_state=42, n_jobs=4)


def fit_predict(name, d, tr, te):
    y = d["Inventory Level"].to_numpy(float)
    if name == ROBUST:
        m = InventoryEstimator().fit(d["Units Sold"].to_numpy(float)[tr], y[tr])
        return m.predict(d["Units Sold"].to_numpy(float)[te]), m
    X = d[FEATURES].to_numpy(float)
    m = (LinearRegression() if name.startswith("Linear") else xgb()).fit(X[tr], y[tr])
    return m.predict(X[te]), m


def compare(d, tr, te, names):
    y = d["Inventory Level"].to_numpy(float)[te]
    return {n: metrics(y, fit_predict(n, d, tr, te)[0]) for n in names}


def better(k, a, b):
    return a[k] > b[k] if k == "r2" else a[k] < b[k]


def summarise(runs, names, base):
    mean = {n: {k: float(np.mean([r[n][k] for r in runs])) for k in KEYS} for n in names}
    wins = {n: {k: int(sum(better(k, r[n], r[base]) for r in runs)) for k in KEYS} for n in names if n != base}
    return mean, wins


def main():
    df = read_dataset(ROOT / "data" / "retail_store_inventory.csv")
    df["season_code"] = df["Seasonality"].map(SEASON)
    names = ["Linear Regression (baseline)", "XGBoost", ROBUST]
    base = names[0]
    d = df[(df["Store ID"] == "S001") & (df["Product ID"] == "P0009")].sort_values("Date").reset_index(drop=True)
    idx = np.arange(len(d))

    tr, te = train_test_split(idx, test_size=0.2, random_state=42)
    paper_split = compare(d, tr, te, names)
    _, robust_model = fit_predict(ROBUST, d, tr, te)
    n_tr = int(round(len(d) * 0.8))
    time_split = compare(d, idx[:n_tr], idx[n_tr:], names)
    runs = [compare(d, *train_test_split(idx, test_size=0.2, random_state=1000 + k), names) for k in range(30)]
    r30_mean, r30_wins = summarise(runs, names, base)
    combos = []
    for (st, pr), g in df.groupby(["Store ID", "Product ID"]):
        if (st, pr) == ("S001", "P0009"):
            continue
        g = g.sort_values("Date").reset_index(drop=True)
        combos.append(compare(g, *train_test_split(np.arange(len(g)), test_size=0.2, random_state=42), names))
    c99_mean, c99_wins = summarise(combos, names, base)

    report = json.loads(REPORT.read_text(encoding="utf-8"))
    pb = report["paper_benchmark"]
    pb["models"] = [m for m in pb["models"] if m["model"] != ROBUST] + [{"model": ROBUST, **paper_split[ROBUST]}]
    paper = pb["paper"]["reported_metrics"]
    pb["robust_improvement_vs_paper_pct"] = {k: (paper[k] - paper_split[ROBUST][k]) / paper[k] * 100 for k in ["mae", "mape", "mse"]}
    pb["recommended_model"] = ROBUST
    pb["robust_model"] = {"lo": robust_model.lo, "hi": robust_model.hi, "w_median": robust_model.W_MEDIAN,
                          "trained_on": "S001/P0009, 584 baris latih (random_state=42)"}
    pb["robustness"] = {
        "models": names, "baseline": base,
        "paper_split": paper_split, "time_split": time_split,
        "random30_mean": r30_mean, "random30_wins_vs_baseline": r30_wins,
        "combos99_mean": c99_mean, "combos99_wins_vs_baseline": c99_wins,
    }
    REPORT.write_text(json.dumps(report, indent=2, ensure_ascii=False), encoding="utf-8")
    for n in names:
        print(f"{n:30s} split jurnal MAPE {paper_split[n]['mape']:.2f} | waktu {time_split[n]['mape']:.2f} | "
              f"30 split {r30_mean[n]['mape']:.2f} R2 {r30_mean[n]['r2']:.3f} | menang30 {r30_wins.get(n, '-')} | menang99 {c99_wins.get(n, '-')}")


if __name__ == "__main__":
    main()
