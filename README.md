# StokPintar Neural — Inventory Intelligence Web App

Aplikasi web analitik inventaris dan machine learning yang dibangun menggunakan **dataset yang diunggah pengguna** (`archive.zip` → `retail_store_inventory.csv`). Semua KPI, tabel, agregasi, dan grafik historis dibaca dari CSV tersebut, bukan data contoh atau angka visual buatan.

## 🌐 Buka online (tanpa install, tanpa login)
**https://devinawiyani-cahyadi.github.io/StokPintar-Neural/**

Versi online berjalan penuh di browser (GitHub Pages): `index.html` + `web/static_api.js` menjawab semua
permintaan `/api/...` langsung di browser. Prediksi XGBoost untuk 100 kombinasi toko×produk dihitung
sebelumnya oleh `build_static.py`, dan model XGBoost estimasi stok diekspor sebagai pohon JSON
(hasilnya identik dengan model Python). Jalankan `python build_static.py` lagi setelah melatih ulang model.

## Fitur

1. **Overview** — ringkasan 73.100 observasi, tren harian penjualan dan stok, produk teratas, dan kontribusi tiap toko. Filter toko, produk, dan periode mengubah grafik berdasarkan data sebenarnya.
2. **AI Demand Forecast** — XGBoost memprediksi `Units Sold` secara rekursif untuk 7–90 hari setelah tanggal observasi terakhir. Riwayat grafik menggunakan observasi aktual; garis prediksi menggunakan output model.
3. **Smart Stock Planner** — menghitung reorder point, safety stock, target stock, dan rekomendasi pembelian berdasarkan prediksi permintaan, lead time, review period, service level, stok yang dimasukkan, dan inbound order.
4. **Model Lab** — membandingkan Linear Regression dengan Gradient Boosting, HistGradientBoosting, XGBoost, LightGBM, Random Forest, Extra Trees, dan **StokPintar Robust** pada subset yang sama dengan penelitian Gagah, plus **uji ketahanan** di 30 split acak, split waktu, dan 99 SKU lain.
5. **Data Explorer** — pencarian, filter, pagination, dan ekspor CSV dari baris dataset.
6. **Stock Estimator** — inferensi interaktif (StokPintar Robust atau XGBoost) memakai variabel penelitian: seasonality, promotion, dan units sold.

## Cara menjalankan (Windows / macOS / Linux)

Pastikan Python 3.10–3.12 sudah terpasang.

Cara paling mudah di Windows: extract ZIP, lalu klik dua kali **START_STOKPINTAR.bat**.

Cara manual:

```bash
# 1. Extract ZIP ini
# 2. Buka terminal pada folder StokPintar_Neural

python -m venv .venv

# Windows PowerShell:
.venv\Scripts\Activate.ps1

# macOS / Linux:
source .venv/bin/activate

python -m pip install --upgrade pip
pip install -r requirements.txt
python app.py
```

Buka browser pada **http://127.0.0.1:5000**. Untuk menghentikan server, tekan `Ctrl + C` di terminal.

Model terlatih dan laporan benchmark sudah disertakan di folder `models/`, sehingga aplikasi dapat langsung dijalankan setelah dependensi dipasang. Untuk melatih ulang dari CSV:

```bash
python train_models.py
```

## Dataset yang dipakai

- 73.100 baris × 15 kolom
- 5 toko (`S001`–`S005`)
- 20 produk (`P0001`–`P0020`)
- 100 kombinasi toko-produk
- Periode 2022-01-01 sampai 2024-01-01
- Granularitas: satu baris per tanggal, toko, dan produk
- Dataset Kaggle bersifat **sintetis**, bukan transaksi nyata dari perusahaan/toko.

File CSV disertakan pada `data/retail_store_inventory.csv`.

## Perbandingan dengan penelitian Gagah (2026)

Paper menggunakan produk `P0009` di toko `S001` (731 observasi), target `Inventory Level`, serta tiga fitur:

- Seasonality: Spring=1, Summer=2, Autumn=3, Winter=4
- Holiday/Promotion
- Units Sold

StokPintar menguji semua model pada subset, fitur, dan test rows yang sama. Pembagian 80:20 menggunakan `train_test_split(test_size=0.2, random_state=42)`. Paper tidak menuliskan random seed; seed 42 digunakan untuk replikasi karena hasil Linear Regression hampir identik dengan angka yang diterbitkan.

| Metric | Paper Linear Regression | XGBoost | **StokPintar Robust** |
|---|---:|---:|---:|
| MAE / MAD | 74.77 | 72.84 | **73.61** |
| MAPE | 34.67% | 32.81% | **34.16%** |
| MSE | 8,608.83 | 8,276.39 | **8,368.73** |
| R² | 0.38 | 0.406 | **0.399** |

### Uji ketahanan (`evaluate_robustness.py`)

Satu split bisa "menguntungkan" model tertentu. Karena itu tiap model diuji ulang di 30 split acak lain,
split waktu, dan 99 kombinasi toko×produk lain. Kemenangan dihitung untuk MAPE · MAE · MSE · R² vs Linear Regression.

| Model | Split waktu MAPE | Rata-rata 30 split MAPE | Rata-rata 30 split R² | Menang (30 split) | Menang (99 SKU) |
|---|---:|---:|---:|---|---|
| Linear Regression (paper) | 46.55% | 48.01% | 0.327 | – | – |
| XGBoost | 45.16% | 48.19% | 0.320 | 14 · 17 · 14 · 14 | 46 · 31 · 21 · 21 |
| **StokPintar Robust** | **44.37%** | **46.42%** | **0.344** | **29 · 30 · 29 · 29** | **82 · 85 · 68 · 68** |

Keunggulan XGBoost hanya muncul di split `random_state=42` (dipilih dengan melihat holdout itu) dan tidak bertahan
di split lain. **StokPintar Robust** (`stock_physics.py`) memakai aturan fisik *unit terjual ≤ stok* sebagai estimator
Bayes; hanya mempelajari 2 angka (stok terendah & tertinggi), dan setelannya dipilih dari 99 SKU lain, bukan dari
data uji paper — sehingga tidak overfitting (selisih R² latih–uji ±0,015). Selisihnya kecil karena dataset ini sintetis:
batas maksimal R² untuk model apa pun ≈ 0,40.

## Batasan ilmiah yang perlu disebutkan

- Perbandingan paper dilakukan pada satu produk dan satu toko saja, bukan keseluruhan 73.100 baris.
- Split paper merupakan random 80:20; ini tidak ideal untuk memvalidasi peramalan masa depan karena data waktu dapat tercampur. Untuk demand forecasting multi-SKU, aplikasi juga menampilkan evaluasi holdout kronologis.
- XGBoost demand forecaster dilatih menggunakan lag penjualan dan fitur kalender yang tersedia sebelum tanggal prediksi. Pada data ini sinyal temporal penjualan lemah: R² holdout sekitar -0.002 dan WAPE sekitar 65.42%. Model sedikit tertinggal dari baseline rata-rata per-SKU pada evaluasi itu. Karena itu prediksi permintaan diberi peringatan dan harus dianggap eksperimental.
- Kolom `Demand Forecast` tidak digunakan sebagai fitur model karena sangat berkorelasi dengan `Units Sold` dan berisiko membocorkan informasi target.
- Dataset berakhir pada 2024-01-01. Forecast dimulai pada 2024-01-02, bukan tanggal terkini. Stok awal/inbound default di planner juga snapshot 2024-01-01; masukkan stok aktual sebelum menggunakan rekomendasi. Stock Estimator pembanding paper hanya dilatih pada subset S001/P0009 dan tidak boleh diasumsikan berlaku untuk semua SKU.
- Fitur rekomendasi adalah alat bantu perencanaan dengan asumsi lead time, service level, dan ketidakpastian dari holdout. Fitur ini bukan sistem pembelian otomatis.

## Referensi penelitian

Gagah Ibnu Mutho’illah & I Kadek Dwi Nuryana (2026), *Penerapan Algoritma Regresi Linear Untuk Memprediksi Stok Inventaris Barang Berdasarkan Tren Musiman Dan Promosi Platform*, MURAKOM, Vol. 2 No. 3, DOI: https://doi.org/10.64365/murakom.v2i3.511.

Dataset: https://www.kaggle.com/datasets/anirudhchauhan/retail-store-inventory-forecasting-dataset
