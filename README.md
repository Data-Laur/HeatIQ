# HeatIQ

**Thermal recovery analytics for data centers.** Upload cooling-loop
telemetry. HeatIQ then:

- scores how ready the site is for waste-heat recovery,
- models the business case live as you move the assumptions, and
- forecasts heat supply with an explainable XGBoost model (SHAP).

```
┌────────────── one container (prod) ──────────────┐
│  FastAPI  /api/*  ── pandas · XGBoost · SHAP     │
│     └─ serves React build (Vite + Tailwind)      │
└──────────────────────────────────────────────────┘
        ▲ GitHub Actions → ACR → Azure Container Apps
```

## Quick start

```bash
make up              # docker compose: API :8000 (docs at /docs) + web :5173, hot reload
# or without Docker:
make setup && make dev
```

Open http://localhost:5173. **Frontier** (real ORNL telemetry), **Oslo EQCAM**
(simulated), and **Synthetic small DC** (simulated) work immediately.
Simulated datasets are labelled as such everywhere, including in PDFs. **TU Wien** is a deliberate schema-mismatch demo:
click *Check schema* to see how HeatIQ rejects data it can't use.

## Repo map

| path | what |
|---|---|
| `backend/app/data/schema.py` | **Start here.** The canonical schema, and normalization of messy customer files into it. |
| `backend/app/data/store.py` | Dataset registry for samples and uploads. Stored in memory; the docstring explains why and when that has to change. |
| `backend/app/ml/model.py` | XGBoost training (time-based split), SHAP, and out-of-distribution detection with per-site models. |
| `backend/app/analytics/` | Scorecard heuristics, business-case math, and the forecast scenario builder. |
| `backend/app/routers/` | HTTP layer only: validation, status codes, and wiring. |
| `frontend/src/pages/` | Upload, Dashboard, and Forecast pages. |
| `frontend/src/hooks/useAsync.js` | Data fetching with race-condition handling. Worth reading. |
| `frontend/src/pdf/` | The PDF report (react-pdf, lazy-loaded). |
| `backend/app/data/prepare_frontier.py`, `prepare_oslo.py` | Worked examples of mapping a customer's export onto the schema. |
| `data/samples/` | The sample datasets. Its README covers provenance and data-quality caveats. |
| `infra/azure/` | One-time Azure setup: ACR, Container Apps, and OIDC for CI. |

## API

| method | path | purpose |
|---|---|---|
| `POST` | `/api/upload` | CSV, CSV.gz, or Parquet, plus a `timezone` form field (default `UTC`). Normalized to hourly; returns capabilities and a normalization report. |
| `GET` | `/api/timezones` | The curated facility-timezone list used by the upload form. |
| `GET` | `/api/datasets` | Samples (with `available` flags) and uploads. |
| `GET` | `/api/scorecard?dataset_id=` | Radar axes, KPIs, and the downsampled time series. |
| `POST` | `/api/business-case` | `{dataset_id, assumptions}` → NPV, payback, CO₂, and cash flow. |
| `GET` | `/api/business-case/defaults` | Slider bounds and defaults, taken from the Pydantic model. |
| `POST` | `/api/forecast` | `{dataset_id, horizon_hours, load_scale}` → predictions, band, and per-hour SHAP. |
| `GET` | `/api/model` · `/api/health` | Model card · liveness probe. |

Interactive docs are at http://localhost:8000/docs.

## Decisions worth knowing (and defending to a customer)

1. **Normalize at the boundary.** Every input is coerced once into hourly,
   UTC, metric data. Nothing downstream handles kW versus MW or °F versus °C.
2. **Time-based validation split.** A random split leaks neighbouring hours
   and inflates accuracy.
3. **Tree models can't extrapolate.** A model trained on Frontier (~12 MW)
   gives nonsense for a 2 MW site. HeatIQ detects this and fits a site
   model, and the UI says so.
4. **SHAP comes from XGBoost's own `pred_contribs`**, not the `shap` package.
   It is the same TreeSHAP math without about 300 MB of dependencies.
5. **The CPU-only XGBoost wheel (`xgboost-cpu`)** brought the image from
   2 GB to under 900 MB.
6. **The model is trained at image build time.** Cold starts stay fast, and
   the image tag pins code, data, and model together.
7. **One container and one replica** while storage is in memory. The upgrade
   path is documented in `store.py`.
8. **Reject early and explain why.** Files are checked against a minimum
   schema: heat quantity and heat temperature. The check reads only the
   header, so a 184 MB file is rejected in milliseconds. The 422 response
   says what to export instead.
9. **Loop flow is optional.** Air-cooled sites have no water loop, and
   XGBoost handles missing features natively.
10. **Every dataset has a facility timezone.** Data is stored in UTC. The
    facility timezone is used to read timestamps that have no UTC offset and
    to compute the hour, day, and month model features, because load follows
    local working hours. Every date in the UI and the PDF is shown as
    "Facility Time" and "UTC" side by side.
11. **Data-quality checks.** Telemetry with no continuity from one reading to
    the next is flagged, because forecasts from it would be meaningless.

## CI/CD

`.github/workflows/ci.yml` runs three jobs:

- **Every push:** ruff and pytest for the backend; eslint and a build for the frontend.
- **Push to `main`:** build the production image, push it to ACR as `:<sha>` and `:latest`, then run `az containerapp update`.

Azure login uses OIDC, so the repo stores no secrets. Setup steps are in
[infra/azure/README.md](infra/azure/README.md).
