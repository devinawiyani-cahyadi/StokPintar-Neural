from __future__ import annotations

from pathlib import Path
import json
import numpy as np
import pandas as pd

DEMAND_FEATURES = [
    "lag_1", "lag_7", "lag_14", "lag_28",
    "rollmean_7", "rollmean_14", "rollmean_28",
    "rollstd_7", "rollstd_14", "rollstd_28",
    "dow", "month", "doy_sin", "doy_cos", "month_sin", "month_cos",
    "store_code", "product_code",
]
GROUP_COLS = ["Store ID", "Product ID"]


def read_dataset(path: str | Path) -> pd.DataFrame:
    df = pd.read_csv(path)
    required = {"Date", "Store ID", "Product ID", "Inventory Level", "Units Sold", "Units Ordered"}
    missing = required - set(df.columns)
    if missing:
        raise ValueError(f"Dataset tidak memiliki kolom wajib: {', '.join(sorted(missing))}")
    df["Date"] = pd.to_datetime(df["Date"], errors="coerce")
    df = df.dropna(subset=["Date", "Store ID", "Product ID", "Units Sold", "Inventory Level"])
    df["Store ID"] = df["Store ID"].astype(str)
    df["Product ID"] = df["Product ID"].astype(str)
    return df.sort_values(["Date", "Store ID", "Product ID"]).reset_index(drop=True)


def encode_ids(df: pd.DataFrame) -> tuple[pd.DataFrame, dict, dict]:
    stores = {v: i for i, v in enumerate(sorted(df["Store ID"].unique()))}
    products = {v: i for i, v in enumerate(sorted(df["Product ID"].unique()))}
    out = df.copy()
    out["store_code"] = out["Store ID"].map(stores).astype(int)
    out["product_code"] = out["Product ID"].map(products).astype(int)
    return out, stores, products


def make_demand_training_frame(df: pd.DataFrame, stores: dict, products: dict) -> pd.DataFrame:
    d = df.sort_values(["Store ID", "Product ID", "Date"]).copy()
    d["store_code"] = d["Store ID"].map(stores).fillna(-1).astype(int)
    d["product_code"] = d["Product ID"].map(products).fillna(-1).astype(int)
    group = d.groupby(GROUP_COLS, sort=False)["Units Sold"]
    for lag in [1, 7, 14, 28]:
        d[f"lag_{lag}"] = group.shift(lag)
    for window in [7, 14, 28]:
        d[f"rollmean_{window}"] = group.transform(lambda s: s.shift(1).rolling(window).mean())
        d[f"rollstd_{window}"] = group.transform(lambda s: s.shift(1).rolling(window).std())
    d["dow"] = d["Date"].dt.dayofweek
    d["month"] = d["Date"].dt.month
    day = d["Date"].dt.dayofyear
    d["doy_sin"] = np.sin(2 * np.pi * day / 365.25)
    d["doy_cos"] = np.cos(2 * np.pi * day / 365.25)
    d["month_sin"] = np.sin(2 * np.pi * d["month"] / 12)
    d["month_cos"] = np.cos(2 * np.pi * d["month"] / 12)
    return d.dropna(subset=DEMAND_FEATURES + ["Units Sold"]).reset_index(drop=True)


def future_demand_features(history: list[float], date: pd.Timestamp, store_code: int, product_code: int) -> dict:
    """Features use only the history available before the forecast date."""
    values = np.asarray(history, dtype=float)
    if len(values) < 28:
        pad = np.full(28 - len(values), float(np.mean(values)) if len(values) else 0.0)
        values = np.concatenate([pad, values])
    day = int(date.dayofyear)
    month = int(date.month)
    result = {
        "lag_1": float(values[-1]),
        "lag_7": float(values[-7]),
        "lag_14": float(values[-14]),
        "lag_28": float(values[-28]),
        "dow": int(date.dayofweek),
        "month": month,
        "doy_sin": float(np.sin(2 * np.pi * day / 365.25)),
        "doy_cos": float(np.cos(2 * np.pi * day / 365.25)),
        "month_sin": float(np.sin(2 * np.pi * month / 12)),
        "month_cos": float(np.cos(2 * np.pi * month / 12)),
        "store_code": int(store_code),
        "product_code": int(product_code),
    }
    for w in [7, 14, 28]:
        tail = values[-w:]
        result[f"rollmean_{w}"] = float(np.mean(tail))
        result[f"rollstd_{w}"] = float(np.std(tail, ddof=1)) if len(tail) > 1 else 0.0
    return result


def generate_forecast(df: pd.DataFrame, model, store_id: str, product_id: str,
                      store_codes: dict, product_codes: dict, horizon: int,
                      demand_rmse: float) -> dict:
    if store_id not in store_codes or product_id not in product_codes:
        raise ValueError("Toko atau produk tidak ditemukan di dataset.")
    sku = df[(df["Store ID"] == store_id) & (df["Product ID"] == product_id)].sort_values("Date")
    if sku.empty:
        raise ValueError("Tidak ada riwayat untuk kombinasi toko dan produk ini.")
    history = sku["Units Sold"].astype(float).tolist()
    last_date = pd.Timestamp(sku["Date"].max())
    predictions = []
    for step in range(1, horizon + 1):
        future_date = last_date + pd.Timedelta(days=step)
        row = future_demand_features(history, future_date, store_codes[store_id], product_codes[product_id])
        pred = float(model.predict(pd.DataFrame([row], columns=DEMAND_FEATURES))[0])
        pred = max(0.0, pred)
        history.append(pred)
        predictions.append({
            "date": future_date.strftime("%Y-%m-%d"),
            "demand": round(pred, 2),
            "lower": round(max(0.0, pred - 1.28 * demand_rmse), 2),
            "upper": round(pred + 1.28 * demand_rmse, 2),
        })
    hist = sku.tail(45)
    mean_daily = float(np.mean([p["demand"] for p in predictions])) if predictions else 0.0
    return {
        "store_id": store_id,
        "product_id": product_id,
        "as_of": last_date.strftime("%Y-%m-%d"),
        "history": [{"date": row["Date"].strftime("%Y-%m-%d"), "demand": int(row["Units Sold"])} for _, row in hist.iterrows()],
        "predictions": predictions,
        "total_demand": round(sum(p["demand"] for p in predictions), 2),
        "average_daily_demand": round(mean_daily, 2),
        "demand_rmse": round(float(demand_rmse), 2),
    }
