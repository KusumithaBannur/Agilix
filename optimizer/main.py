"""HTTP API for the optimizer. Run with:  uvicorn main:app --reload --port 8000"""

from fastapi import FastAPI, HTTPException

from estimator import load_model, model_path, suggest
from models import EstimateRequest, EstimateResponse, PlanRequest, PlanResponse
from request_log import add_request_logging
from solver import plan_sprint

app = FastAPI(
    title="Agilix optimizer",
    description=(
        "Plans a sprint with Google OR-Tools (who does which task, within capacity, skills and "
        "dependencies) and suggests story points for a task."
    ),
    version="0.1.0",
)
add_request_logging(app)


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


# A plain "def" (not "async def"): FastAPI runs it in a worker thread,
# so a slow solve does not block other requests.
@app.post("/optimize", response_model=PlanResponse)
def optimize(request: PlanRequest) -> PlanResponse:
    return plan_sprint(request)


@app.post("/estimate", response_model=EstimateResponse)
def estimate(request: EstimateRequest) -> EstimateResponse:
    model = load_model(model_path())
    if model is None:
        raise HTTPException(
            status_code=503,
            detail="The story point model is not trained yet. Run: python train_estimator.py",
        )
    result = suggest(model, request.title, request.description, request.team_story_points)
    return EstimateResponse(story_points=result.story_points, basis=result.basis)
