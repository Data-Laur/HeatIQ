# Sample datasets

The API lists every sample at `GET /api/datasets` and marks each one
`available: false` until its file is in this folder.

| id | committed file | role | source |
|---|---|---|---|
| `frontier` | `frontier.csv` (530 KB) | **Real telemetry.** The model trains on this file. | Mapped from `Frontier_Cooling_Data.csv` (6.3 MB, also committed) |
| `oslo-eqcam` | `oslo_eqcam.csv` (1.6 MB) | Working sample, air-cooled. **Simulated dataset for demo purposes** | Mapped from `NUHEIC_Oslo_EQCAM_Dataset.csv` |
| `synthetic-small` | `synthetic_small_dc.csv` | Working sample. **Simulated dataset for demo purposes** | `make data` |
| `tuwien-vienna` | `tuwien_vienna_extract.csv` (370 KB) | **Schema-mismatch demo**: rejected on purpose | First 3,000 rows of `Tu Wien_Vienna_Dataset2_Combined.csv` |

The two raw files (`NUHEIC_Oslo_EQCAM_Dataset.csv` at 135 MB and
`Tu Wien_Vienna_Dataset2_Combined.csv` at 184 MB) also live in this folder.
They are excluded by `.gitignore` and `.dockerignore`, because GitHub rejects
files over 100 MB and they would bloat the Docker image. The small derived
files above are what the app loads and what git tracks.

## Canonical columns

Every dataset is normalized to these columns at hourly resolution
(see `backend/app/data/schema.py`):

| column | unit | need |
|---|---|---|
| `timestamp` | ISO-8601, UTC | **required** |
| `compute_power_mw` | MW (kW is converted) | **required**, unless `total_waste_heat_mw` is present |
| `supply_temp_c` | °C (°F is converted) | **required**: coolant or exhaust-air temperature at the recovery point |
| `accessory_power_mw` | MW | recommended: cooling plus overhead; with IT power it gives PUE |
| `total_waste_heat_mw` | MW | recommended: if missing, it is estimated from electrical power |
| `total_flow_gpm` | US gal/min | optional: water-cooled sites only; XGBoost handles its absence |

`month`, `hour`, and `day_of_week` are always derived from `timestamp`, in
the dataset's **facility timezone**. Timestamps are stored in UTC. A timestamp
with no UTC offset is read in the facility timezone. The samples' timezones
are: Frontier `US/Eastern`, Oslo `Europe/Oslo`, TU Wien `Europe/Vienna`, and
synthetic `UTC`. For uploads, pick the timezone on the Upload page; the default
is UTC.

A file that fails a **required** check is rejected by its header alone, before
the full file is parsed. The response is a structured 422 error that lists
what is missing, explains why look-alike columns (for example chip
temperatures) don't qualify, and names the recommended extras.

## Frontier (ORNL)

This is real 10-minute telemetry from Frontier for calendar year 2023: three
cooling sub-loops plus totals, compute and accessory power, and PUE. The
global model trains on the mapped file (`make train`).

To regenerate `frontier.csv`, run this from `backend/`:

```bash
python -m app.data.prepare_frontier ../data/samples/Frontier_Cooling_Data.csv
```

| HeatIQ | Frontier source | reasoning |
|---|---|---|
| `compute_power_mw` | `Frontier Compute Power` | Direct (MW). |
| `accessory_power_mw` | `Frontier Facility accessory Power` | Direct. Compute + accessory equals Total, verified. |
| `supply_temp_c` | `Overall-average Coolant Return Temp` | **Return, not supply.** See below. |
| `total_flow_gpm` | `Overall Coolant FLow` | Direct. |
| `total_waste_heat_mw` | `Overall_WasteHeat` | Metered. Equals the sum of the sub-loops, verified. |

**Why the return temperature?** HeatIQ's `supply_temp_c` means "the
temperature of the heat offered to a recovery system." At Frontier that is the
hot water returning from the machine: about 31 °C on average, and at or above
30 °C in 70% of hours. Frontier's "Coolant Supply Temp" is the cold water
going in: about 20 °C, and never at or above 30 °C. The return column is already
flow-weighted across the sub-loops.

**Cleaning steps:**

- **Timestamps are US Eastern wall-clock time**, so the mapper converts them to UTC. The 02:00 hour is missing on 2023-03-12.
- **Cooling-meter dropout:** 122 rows on 2023-04-01 and 04-02 read zero flow and zero heat while compute was still running. They are treated as missing.

**Model accuracy is realistic, not flattering.**

| measure | R² |
|---|---|
| Time-based holdout (late Oct – Dec), what the app reports | **0.54** (MAE 1.2 MW) |
| Naive "heat = 0.8 × compute" | 0.48 |
| Random split (leaky; for comparison only) | 0.86 |

The likely ceiling is the cold supply temperature: heat equals flow × (return
− supply), and the cold supply temperature is not one of the model inputs.

## Oslo EQCAM (NUHEIC)

To regenerate the committed file, run this from `backend/`:

```bash
python -m app.data.prepare_oslo "../data/samples/NUHEIC_Oslo_EQCAM_Dataset.csv"
```

The mapper is `backend/app/data/prepare_oslo.py`. It explains each line:

| HeatIQ | Oslo source | reasoning |
|---|---|---|
| `compute_power_mw` | `IT_Load / 1000` | Units assumed to be kW, because the 100–1,000 range fits a small DC. |
| `accessory_power_mw` | `(Total_Load − IT_Load) / 1000` | `PUE == Total_Load / IT_Load` exactly, verified. |
| `supply_temp_c` | `OutletTemp` | The site is air-cooled. Exhaust air is where the heat is available. |
| `total_waste_heat_mw` | `(IT_Load + CoolingPower) / 1000` | IT heat plus the cooling plant's own input. Not metered, so this is an estimate. |
| `total_flow_gpm` | — | No water loop. `FanSpeed` is in RPM and can't be converted without the fan curve. |

Timestamps step exactly 10 minutes straight through daylight-saving changes,
so they are not Oslo wall-clock time. They are treated as UTC.

**This is a simulated dataset.** The app labels it "Simulated dataset for demo
purposes" on the sample card, in the dataset picker, on the Dashboard and
Forecast pages, and in exported PDFs. The analysis below is why.

**Data-quality findings** (the prepare script and the app both report these):

- **Rows look independently generated.** The lag-1 autocorrelation of IT load is 0.002, where real telemetry is about 0.9 or higher.
- **No seasonality or daily cycle.** Mean outdoor temperature is 21.5 °C in every month, with a range of −5 to 45 °C. Solar irradiance is the same at midnight as at noon.
- **Impossible cooling values.** In 5% of rows, `CoolingPower` is larger than all non-IT load.
- **What still works:** the scorecard and business case.
- **What doesn't:** forecasts carry no real signal. The model's R² is high only because the target is computed from its own inputs.

## TU Wien (schema-mismatch demo)

This is per-server cloud telemetry (`Series`, `CPU_Load`, `CPU1_Temperature`,
`Power`, and so on). It has no cooling power, PUE, coolant or exhaust
temperature, or facility-level IT power, so HeatIQ rejects it on purpose. To
see the error, click **Check schema** on the Upload page, or upload the
extract. To regenerate the extract:

```bash
head -n 3001 "data/samples/Tu Wien_Vienna_Dataset2_Combined.csv" > data/samples/tuwien_vienna_extract.csv
```
