"""Fit a seasonal Bernoulli model to complete city trigger days per request."""
from datetime import date
from pydantic import BaseModel, Field, StrictBool


class Observation(BaseModel):
    day: date
    trigger: StrictBool


class Sample(BaseModel):
    month: int = Field(ge=1, le=12)
    days: list[Observation] = Field(max_length=3660)


def predict(sample: Sample):
    rows = sorted(sample.days, key=lambda d: d.day)
    if len(rows) < 730 or len({row.day for row in rows}) != len(rows):
        return {"state": "insufficient"}

    def fit(train, month):
        prior = sum(r.trigger for r in train) / len(train)
        group = [r for r in train if r.day.month == month]
        return (sum(r.trigger for r in group) + 30 * prior) / (len(group) + 30)

    train, holdout = rows[:-365], rows[-365:]
    monthly = {m: fit(train, m) for m in range(1, 13)}
    baseline = sum(r.trigger for r in train) / len(train)
    score = sum((monthly[r.day.month] - r.trigger) ** 2 for r in holdout) / len(holdout)
    reference = sum((baseline - r.trigger) ** 2 for r in holdout) / len(holdout)
    return {"state": "fitted", "validDays": len(rows), "probability": fit(rows, sample.month),
            "brier": score, "baseline": reference}
