"""Centralised configuration.

Why pydantic-settings instead of scattered `os.getenv` calls?
  * Every setting is declared in ONE place with a type and a default.
  * Values are validated at startup -- a typo like HEATIQ_THRESHOLD_C=thirty
    crashes immediately instead of causing a confusing bug hours later.
  * In Azure Container Apps you set these as environment variables on the
    container; nothing in the code changes between dev and prod
    (the "12-factor app" principle: config lives in the environment).
"""

from functools import lru_cache
from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict

# Resolve paths relative to this file, NOT the current working directory.
# CWD differs between `pytest`, `uvicorn`, and Docker, so relative paths like
# "data/samples" would break depending on where you launched from.
BACKEND_DIR = Path(__file__).resolve().parent.parent
REPO_DIR = BACKEND_DIR.parent


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="HEATIQ_", env_file=".env", extra="ignore")

    # 30 C is the rule-of-thumb minimum supply temperature for *direct* reuse of
    # data-center heat in low-temperature (4th/5th gen) district heating or
    # building space heating. Below it you need a heat pump to "lift" the
    # temperature, which costs electricity and erodes the business case.
    threshold_c: float = 30.0

    data_dir: Path = REPO_DIR / "data" / "samples"
    model_dir: Path = BACKEND_DIR / "models"
    static_dir: Path = BACKEND_DIR / "static"  # built React app (prod image only)

    max_upload_mb: int = 50
    cors_origins: str = "http://localhost:5173"

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]


@lru_cache
def get_settings() -> Settings:
    # lru_cache makes this a cheap singleton, and FastAPI can still override it
    # in tests via `app.dependency_overrides[get_settings] = ...`.
    return Settings()
