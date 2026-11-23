# =============================================================================
# Production image: ONE container serving the API and the built React app.
# This is what CI pushes to Azure Container Registry and Container Apps runs.
#
# Multi-stage build: each FROM starts a fresh stage, and only what we COPY
# --from an earlier stage reaches the final image. Node, npm and node_modules
# (hundreds of MB) never ship to production -- only the compiled static files.
# =============================================================================

# ---- Stage 1: build the frontend --------------------------------------------
FROM node:22-alpine AS web
WORKDIR /src
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

# ---- Stage 2: install Python deps + train the model --------------------------
FROM python:3.12-slim AS api
RUN apt-get update && apt-get install -y --no-install-recommends libgomp1 \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app/backend
COPY backend/requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt

COPY backend/app ./app
COPY data/samples /app/data/samples

# Train at BUILD time, not at container start:
#  * Cold starts on Container Apps stay fast (scale-from-zero matters).
#  * The model is baked into an immutable, versioned image: the image tag
#    tells you exactly which code + data + model is running.
RUN python -m app.ml.train

COPY --from=web /src/dist ./static

# Don't run as root: if the app is ever compromised, the attacker gets an
# unprivileged user, not root inside the container.
RUN useradd --create-home heatiq && chown -R heatiq /app
USER heatiq

ENV PYTHONUNBUFFERED=1 \
    HEATIQ_DATA_DIR=/app/data/samples \
    HEATIQ_MODEL_DIR=/app/backend/models \
    HEATIQ_STATIC_DIR=/app/backend/static
EXPOSE 8000
# No --reload in prod. 1 worker because the dataset store is in-memory
# (multiple workers would each have their own uploads). Scale with replicas
# only after moving storage out of process -- see app/data/store.py.
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--workers", "1"]
