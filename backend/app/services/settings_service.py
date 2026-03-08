from __future__ import annotations

from sqlalchemy.orm import Session

from ..models import AppSetting
from .product_matching import DEFAULT_MATCH_THRESHOLD

MATCH_THRESHOLD_KEY = "match_threshold"


def get_match_threshold(db: Session) -> float:
    row = db.query(AppSetting).filter(AppSetting.key == MATCH_THRESHOLD_KEY).first()
    if not row:
        return DEFAULT_MATCH_THRESHOLD
    try:
        value = float(row.value)
    except (TypeError, ValueError):
        return DEFAULT_MATCH_THRESHOLD
    return _clamp_threshold(value)


def set_match_threshold(db: Session, threshold: float) -> float:
    value = _clamp_threshold(threshold)
    row = db.query(AppSetting).filter(AppSetting.key == MATCH_THRESHOLD_KEY).first()
    if not row:
        row = AppSetting(key=MATCH_THRESHOLD_KEY, value=f"{value:.4f}")
        db.add(row)
    else:
        row.value = f"{value:.4f}"
    db.commit()
    return value


def _clamp_threshold(value: float) -> float:
    return max(0.0, min(1.0, float(value)))
