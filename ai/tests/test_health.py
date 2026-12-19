import asyncio
import secrets

import httpx
import pytest
from fastapi import Depends, FastAPI

from app.main import create_app
from app.security import require_internal_key


def get(application: FastAPI, path: str, headers: dict[str, str] | None = None) -> httpx.Response:
    async def run() -> httpx.Response:
        async with application.router.lifespan_context(application):
            async with httpx.AsyncClient(
                transport=httpx.ASGITransport(app=application), base_url="http://service.test"
            ) as client:
                return await client.get(path, headers=headers)
    return asyncio.run(run())


def test_health_reports_process_not_predictions(monkeypatch):
    monkeypatch.setenv("AI_INTERNAL_KEY", secrets.token_urlsafe(32))
    response = get(create_app(), "/health")
    assert response.status_code == 200
    assert response.json() == {"status": "ok", "model_state": "untrained"}


def test_no_stub_prediction_routes(monkeypatch):
    monkeypatch.setenv("AI_INTERNAL_KEY", secrets.token_urlsafe(32))
    assert get(create_app(), "/predict/risk").status_code == 404


@pytest.mark.parametrize("value", [None, "unsafe-short-value", " " * 35])
def test_invalid_config_stops_startup_without_echoing_value(monkeypatch, value):
    if value is None:
        monkeypatch.delenv("AI_INTERNAL_KEY", raising=False)
    else:
        monkeypatch.setenv("AI_INTERNAL_KEY", value)
    with pytest.raises(RuntimeError, match="AI_INTERNAL_KEY must contain") as failure:
        get(create_app(), "/health")
    assert value is None or value not in str(failure.value)


def test_private_dependency_accepts_only_configured_key(monkeypatch):
    key = secrets.token_urlsafe(32)
    monkeypatch.setenv("AI_INTERNAL_KEY", key)
    application = create_app()

    # Test-only private route; no fake inference endpoint in the product.
    @application.get("/private", dependencies=[Depends(require_internal_key)])
    async def private() -> dict[str, bool]:
        return {"allowed": True}

    assert get(application, "/private").status_code == 401
    invalid = get(application, "/private", {"X-Internal-Key": "different-value"})
    assert invalid.status_code == 401
    assert "different-value" not in invalid.text
    assert get(application, "/private", {"X-Internal-Key": key}).json() == {"allowed": True}


def test_advisory(monkeypatch):
    from datetime import date, timedelta
    key = secrets.token_urlsafe(32)
    monkeypatch.setenv("AI_INTERNAL_KEY", key)
    application = create_app()

    async def run():
        async with application.router.lifespan_context(application):
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=application),
                                         base_url="http://test") as client:
                payload = {"month": 6, "days": []}
                assert (await client.post("/advisory", json=payload)).status_code == 401
                client.headers["X-Internal-Key"] = key
                assert (await client.post("/advisory", json=payload)).json()["state"] == "insufficient"
                for i in range(1095):
                    day = date(2020, 1, 1) + timedelta(days=i)
                    payload["days"].append({"day": str(day), "trigger": day.month == 6})
                result = (await client.post("/advisory", json=payload)).json()
                assert result["probability"] > 0.7
                assert result["brier"] < result["baseline"]
    asyncio.run(run())
