"""Root router for API v2 endpoints."""

from fastapi import APIRouter

from app.api.v2.documents import router as documents_router

router = APIRouter()
router.include_router(documents_router)

__all__ = ["router"]
