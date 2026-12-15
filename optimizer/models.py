"""Request and response shapes for the optimizer API.

JSON uses camelcase (like the Node backend); Python code uses snake_case.
"""
from datetime import date
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator
from pydantic.alias_generators import to_camel

class CamelModel(BaseModel):
    # Read and write JSON keys in camelCase, e.g. available_hours <-> availableHours.
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)


class Member(CamelModel):
    id: int = Field(gt=0)
    # Hours this member can work in this sprint (already reduced for leave, holidays, ...).
    available_hours: float = Field(ge=0, le=2000)
    skill_ids: list[int] = []


class Task(CamelModel):
    id: int = Field(gt=0)
    priority: int = Field(ge=1, le=4)
    story_points: int | None = Field(default=None, gt=0)
    deadline: date | None = None
    required_skill_id: int | None = None
    depends_on: list[int] = []


class Sprint(CamelModel):
    start_date: date
    end_date: date

    @model_validator(mode="after")
    def end_not_before_start(self):
        if self.end_date < self.start_date:
            raise ValueError("endDate cannot be before startDate")
        return self


class PlanRequest(CamelModel):
    hours_per_point: float = Field(gt=0)
    sprint: Sprint
    members: list[Member] = Field(max_length=200)
    tasks: list[Task] = Field(max_length=1000)
    # Tasks already planned in an earlier sprint: they count as done for dependencies.
    already_planned_task_ids: list[int] = []

    @model_validator(mode="after")
    def ids_are_unique(self):
        if len({m.id for m in self.members}) != len(self.members):
            raise ValueError("member ids must be unique")
        if len({t.id for t in self.tasks}) != len(self.tasks):
            raise ValueError("task ids must be unique")
        return self


class Assignment(CamelModel):
    task_id: int
    member_id: int
    hours: float


Reason = Literal[
    "no_story_points",
    "no_member_with_skill",
    "too_big",
    "dependency_not_planned",
    "not_enough_capacity",
]


class UnplannedTask(CamelModel):
    task_id: int
    reason: Reason
    message: str


class MemberLoad(CamelModel):
    member_id: int
    planned_hours: float
    available_hours: float


class PlanResponse(CamelModel):
    status: Literal["optimal", "feasible"]
    assignments: list[Assignment]
    unplanned: list[UnplannedTask]
    member_load: list[MemberLoad]
    

class EstimateRequest(CamelModel):
    title: str = Field(min_length=1, max_length=200)
    description: str | None = Field(default=None, max_length=10_000)
    # Story points the team has already given its other tasks. The suggestion is scaled
    # to them, because each team uses points in its own way.
    team_story_points: list[int] = Field(default=[], max_length=5000)

    @model_validator(mode="after")
    def points_are_positive(self):
        if any(p <= 0 for p in self.team_story_points):
            raise ValueError("teamStoryPoints must all be positive")
        return self


class EstimateResponse(CamelModel):
    story_points: int
    # "team": scaled to the team's own estimates; "default": the team has fewer than 3
    # estimated tasks, so the typical size in the training data was used.
    basis: Literal["team", "default"]
