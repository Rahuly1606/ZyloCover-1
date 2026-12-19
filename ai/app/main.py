from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from typing import Literal

from fastapi import FastAPI, Depends
from .security import require_internal_key
from .advisory import Sample, predict
from pydantic import BaseModel

from .security import load_internal_key


class Health(BaseModel):
    status: Literal["ok"] = "ok"
    model_state: Literal["untrained"] = "untrained"


@asynccontextmanager
async def lifespan(application: FastAPI) -> AsyncIterator[None]:
    application.state.internal_key = load_internal_key()
    yield


def create_app() -> FastAPI:
    application = FastAPI(
        title="ZyloCover internal AI service",
        lifespan=lifespan,
        docs_url=None,
        redoc_url=None,
        openapi_url=None,
    )

    @application.get("/health", response_model=Health)
    async def health() -> Health:
        # A running HTTP process is not evidence of a trained model.
        return Health()

    @application.post("/advisory", dependencies=[Depends(require_internal_key)])
    def advisory(sample: Sample):
        return predict(sample)

    return application


app = create_app()
