from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlmodel import Session, select

from ..db import get_session
from ..models import Element, IfcModel
from ..serializers import element_json, model_json
from .buildings import _remove_model_files

router = APIRouter(prefix="/api/models", tags=["models"])


class OffsetIn(BaseModel):
    x: float = 0.0
    y: float = 0.0
    z: float = 0.0
    rotationDeg: float = 0.0


class ModelPatch(BaseModel):
    discipline: str | None = None
    offset: OffsetIn | None = None


def _get(s: Session, model_id: str) -> IfcModel:
    model = s.get(IfcModel, model_id)
    if model is None:
        raise HTTPException(404, "Model not found")
    return model


@router.get("/{model_id}")
def get_model(model_id: str, s: Session = Depends(get_session)) -> dict:
    return model_json(_get(s, model_id))


@router.patch("/{model_id}")
def update_model(model_id: str, body: ModelPatch, s: Session = Depends(get_session)) -> dict:
    model = _get(s, model_id)
    if body.discipline is not None:
        model.discipline = body.discipline.strip() or None
    if body.offset is not None:
        o = body.offset
        model.offset_x, model.offset_y, model.offset_z, model.offset_rotation_deg = o.x, o.y, o.z, o.rotationDeg
    s.add(model)
    s.commit()
    s.refresh(model)
    return model_json(model)


@router.delete("/{model_id}", status_code=204)
def delete_model(model_id: str, s: Session = Depends(get_session)) -> None:
    model = _get(s, model_id)
    _remove_model_files(model.id)
    s.delete(model)
    s.commit()


@router.get("/{model_id}/classes")
def get_classes(model_id: str, s: Session = Depends(get_session)) -> list[str]:
    """The IFC classes in this file, spelled as in the IFC schema."""
    _get(s, model_id)
    return sorted(s.exec(select(Element.ifc_class).where(Element.model_id == model_id).distinct()).all())


@router.get("/{model_id}/elements/{global_id}")
def get_element(model_id: str, global_id: str, s: Session = Depends(get_session)) -> dict:
    element = s.exec(
        select(Element).where(Element.model_id == model_id, Element.global_id == global_id)
    ).first()
    if element is None:
        raise HTTPException(404, "Element not found")
    return element_json(element)
