"""HTTP API for the optimizer. Run with:  uvicorn main:app --reload --port 8000"""

from fastapi import FastAPI

from models import PlanRequest, PlanResponse
from solver import plan_sprint

app = FastAPI(
    title="Agilix optimizer",
    description="Plans a sprint with Google OR-Tools: who does which task, within capacity, skills and dependencies.",
    version="0.1.0",
)


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


# A plain "def" (not "async def"): FastAPI runs it in a worker thread,
# so a slow solve does not block other requests.
@app.post("/optimize", response_model=PlanResponse)
def optimize(request: PlanRequest) -> PlanResponse:
    return plan_sprint(request)