"""Project level character identity links."""

from fastapi import APIRouter, HTTPException, Query

from app.schemas.character import CharacterIdentityList
from app.services.character_identity_service import CharacterIdentityError, CharacterIdentityService

router = APIRouter(prefix="/projects", tags=["character-identities"])


@router.get("/character-identities", response_model=CharacterIdentityList)
def get_character_identities(title: str = Query(..., min_length=1)) -> CharacterIdentityList:
    try:
        return CharacterIdentityService().get(title)
    except CharacterIdentityError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@router.put("/character-identities", response_model=CharacterIdentityList)
def save_character_identities(
    payload: CharacterIdentityList,
    title: str = Query(..., min_length=1),
) -> CharacterIdentityList:
    try:
        return CharacterIdentityService().save(title, payload)
    except CharacterIdentityError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
