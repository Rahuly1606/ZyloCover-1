"""Validate process configuration once, and authenticate private routes."""

import hmac
import os
from typing import Annotated

from fastapi import Header, HTTPException, Request, status


def load_internal_key() -> bytes:
    value = os.environ.get("AI_INTERNAL_KEY", "")
    if len(value) < 32 or not all("!" <= char <= "~" for char in value):
        # Never include the supplied value in exception text or logs.
        raise RuntimeError("AI_INTERNAL_KEY must contain at least 32 printable, non-space ASCII characters")
    return value.encode("ascii")


async def require_internal_key(
    request: Request,
    supplied: Annotated[str | None, Header(alias="X-Internal-Key")] = None,
) -> None:
    """Reusable dependency; attach to all non-health service endpoints."""
    if supplied is None or not hmac.compare_digest(
        supplied.encode("utf-8"), request.app.state.internal_key
    ):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Unauthorized")
