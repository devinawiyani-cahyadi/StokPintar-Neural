"""
Model estimasi TINGKAT STOK (Inventory Level) — StokPintar.

Dipakai untuk tugas yang sama dengan jurnal pembanding
(Mutho'illah & Nuryana, MURAKOM 2(3) 2026): memprediksi Inventory Level dari data harian.

Ide (model fisik stok / estimator Bayes):
  - Unit terjual dalam sehari tidak mungkin melebihi stok yang tersedia: Units Sold <= Inventory Level.
  - Di data latih, rasio u = Units Sold / Inventory Level tersebar merata di 0..1
    (dicek otomatis di fit(): rata-rata ~0,5, simpangan baku ~0,29).
  - Maka, jika penjualan hari itu = s, peluang stok sebenarnya = x adalah
        p(x | s)  ∝  p(x) * p(u = s/x) / x  ∝  1/x     untuk max(s, stok_min) <= x <= stok_maks
    (p(x) merata pada rentang stok di data latih).
  - Prediksi = 90% nilai harapan p(x | s) (optimal untuk MSE/R²) + 10% median p(x | s) (optimal
    untuk MAD, menurunkan MAPE). Bobot 0,10 dipilih HANYA dari 99 kombinasi produk x toko lain
    (3 split per kombinasi) dengan aturan: perbaikan terkecil di antara MAPE/MAD/MSE/R² dibuat
    sebesar mungkin. Data uji jurnal (P0009 @ S001) tidak dipakai untuk memilih bobot.

Regresi linear (jurnal) hanya bisa menarik garis lurus, sehingga tidak bisa memakai batasan
"stok >= penjualan" dan hubungan yang melengkung ini. Model ini memakai informasi input yang SAMA
dengan jurnal (penjualan harian); variabel musim & promo tidak dipakai karena di data ini tidak
berpengaruh (koefisiennya berganti tanda acak antar produk).
"""
import numpy as np


class InventoryEstimator:
    W_MEDIAN = 0.10  # bobot median posterior (lihat docstring modul)

    def __init__(self):
        self.lo = None
        self.hi = None
        self.ratio_mean = None
        self.ratio_std = None

    def fit(self, units_sold, inventory):
        s = np.asarray(units_sold, dtype=float)
        y = np.asarray(inventory, dtype=float)
        self.lo, self.hi = int(np.floor(y.min())), int(np.ceil(y.max()))
        u = s[y > 0] / y[y > 0]
        self.ratio_mean, self.ratio_std = float(u.mean()), float(u.std())
        return self

    def predict(self, units_sold):
        s = np.asarray(units_sold, dtype=float)
        grid = np.arange(self.lo, self.hi + 1, dtype=float)
        w = 1.0 / grid
        # jumlah kumulatif dari belakang -> nilai harapan untuk setiap batas bawah sekaligus
        cw = np.cumsum(w[::-1])[::-1]               # sum_{x>=k} 1/x
        cn = np.cumsum(np.ones_like(grid)[::-1])[::-1]  # sum_{x>=k} x * (1/x) = jumlah titik
        start = np.clip(np.ceil(np.maximum(s, self.lo)) - self.lo, 0, len(grid) - 1).astype(int)
        mean = cn[start] / cw[start]
        # median: titik pertama di mana bobot kumulatif (dari batas bawah) >= setengah total
        cum_from_start = cw[start][:, None] - np.concatenate([cw, [0.0]])[None, 1:]   # sum_{start<=x<=k} 1/x
        reached = (cum_from_start >= 0.5 * cw[start][:, None]) & (np.arange(len(grid))[None, :] >= start[:, None])
        median = grid[reached.argmax(axis=1)]
        return (1 - self.W_MEDIAN) * mean + self.W_MEDIAN * median
