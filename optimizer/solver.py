"""Sprint planning with Google OR-Tools CP-SAT.

Decides which tasks go into the sprint and who does each one, so that:
  - every task has at most one owner,
  - nobody gets more hours than they have,
  - a task needing a skill goes to someone with that skill,
  - a task is only planned if the tasks it depends on are planned too (now or earlier),
and the most important work is chosen: first as many priority-1 tasks as possible,
then priority 2, and so on. A deadline inside the sprint breaks ties.
Then, keeping that choice, the work is shared out so the busiest member is as
lightly loaded as possible.

Every task that is left out gets a reason.
"""

import math

from ortools.sat.python import cp_model

from models import Assignment, MemberLoad, PlanRequest, PlanResponse, Task, UnplannedTask

# CP-SAT only works with whole numbers, so hours are counted in hundredths (2.5 h -> 250).
SCALE = 100


def _fmt(hundredths: int) -> str:
    """250 -> '2.5'"""
    return f"{hundredths / SCALE:g}"


def _task_value(task: Task, base: int, sprint_end) -> int:
    """How much the plan gains from including this task.

    Priority 1 is worth base^3, priority 2 base^2, priority 3 base, priority 4 one (all doubled).
    With base = 2 * number_of_tasks + 1, one task of a higher priority is worth more than
    all lower-priority tasks together, so the solver never drops urgent work to fit
    several less important tasks. The +1 for a deadline inside the sprint only breaks ties
    between tasks of the same priority.
    """
    value = 2 * base ** (4 - task.priority)
    if task.deadline is not None and task.deadline <= sprint_end:
        value += 1
    return value


def plan_sprint(request: PlanRequest, time_limit_seconds: float = 10.0) -> PlanResponse:
    members = request.members
    already_planned = set(request.already_planned_task_ids)

    # Capacity per member and size per task, in hundredths of an hour.
    capacity = {m.id: math.floor(m.available_hours * SCALE + 1e-9) for m in members}
    cost: dict[int, int] = {}

    unplanned: dict[int, UnplannedTask] = {}
    # For each task that could be planned: the members able to do it.
    candidates: dict[int, list[int]] = {}

    # Step 1: rule out tasks that can never be planned, whatever else is chosen.
    for task in request.tasks:
        if task.story_points is None:
            unplanned[task.id] = UnplannedTask(
                task_id=task.id,
                reason="no_story_points",
                message="Has no story points yet, so its size is unknown. Estimate it first.",
            )
            continue

        cost[task.id] = round(task.story_points * request.hours_per_point * SCALE)

        skilled = [
            m.id
            for m in members
            if task.required_skill_id is None or task.required_skill_id in m.skill_ids
        ]
        if not skilled:
            unplanned[task.id] = UnplannedTask(
                task_id=task.id,
                reason="no_member_with_skill",
                message=f"Nobody in the team has the required skill (skill {task.required_skill_id}).",
            )
            continue

        able = [m for m in skilled if capacity[m] >= cost[task.id]]
        if not able:
            most = max(capacity[m] for m in skilled)
            unplanned[task.id] = UnplannedTask(
                task_id=task.id,
                reason="too_big",
                message=(
                    f"Needs {_fmt(cost[task.id])} hours, but the most any suitable member "
                    f"has in this sprint is {_fmt(most)} hours. Split it into smaller tasks."
                ),
            )
            continue

        candidates[task.id] = able

    # Step 2: build the model for the remaining tasks.
    model = cp_model.CpModel()

    # x[task, member] = 1 means "this member does this task in this sprint".
    x = {
        (t, m): model.new_bool_var(f"task{t}_member{m}")
        for t, able in candidates.items()
        for m in able
    }

    # planned[task] = 1 means "this task is in the sprint". It has exactly one owner then.
    planned = {}
    for t, able in candidates.items():
        planned[t] = model.new_bool_var(f"planned{t}")
        model.add(sum(x[t, m] for m in able) == planned[t])

    # Nobody gets more hours than they have.
    for m in capacity:
        load = [cost[t] * x[t, m] for t in candidates if (t, m) in x]
        if load:
            model.add(sum(load) <= capacity[m])

    # A task can only be planned if every task it depends on is planned (now or earlier).
    tasks_by_id = {task.id: task for task in request.tasks}
    for t in candidates:
        for dependency in tasks_by_id[t].depends_on:
            if dependency in already_planned:
                continue
            if dependency in planned:
                model.add_implication(planned[t], planned[dependency])
            else:
                # The dependency cannot be planned at all (e.g. no story points).
                model.add(planned[t] == 0)

    # Phase 1: choose the most valuable set of tasks.
    base = 2 * len(candidates) + 1
    sprint_end = request.sprint.end_date
    total_value = sum(
        _task_value(tasks_by_id[t], base, sprint_end) * planned[t] for t in planned
    )
    model.maximize(total_value)

    solver = cp_model.CpSolver()
    solver.parameters.max_time_in_seconds = time_limit_seconds / 2
    solver.parameters.num_workers = 8
    status = solver.solve(model)
    if status not in (cp_model.OPTIMAL, cp_model.FEASIBLE):
        raise RuntimeError(f"Solver failed with status {solver.status_name(status)}")

    # Phase 2: keep that value, and share the work fairly: make the busiest member's
    # load (as a percentage of their own capacity) as small as possible.
    if status == cp_model.OPTIMAL and planned:
        model.add(total_value == round(solver.objective_value))
        busiest = model.new_int_var(0, 100, "busiest_load_percent")
        for m in capacity:
            load = [cost[t] * x[t, m] for t in candidates if (t, m) in x]
            if load and capacity[m] > 0:
                model.add(100 * sum(load) <= busiest * capacity[m])
        # Start the search from the phase 1 answer, which is already valid.
        for var in x.values():
            model.add_hint(var, solver.value(var))
        model.minimize(busiest)
        status = solver.solve(model)
        if status not in (cp_model.OPTIMAL, cp_model.FEASIBLE):
            raise RuntimeError(f"Solver failed with status {solver.status_name(status)}")

    # Step 3: read the answer.
    assignments: list[Assignment] = []
    used = {m: 0 for m in capacity}
    planned_ids = set()
    for (t, m), var in x.items():
        if solver.value(var):
            assignments.append(Assignment(task_id=t, member_id=m, hours=cost[t] / SCALE))
            used[m] += cost[t]
            planned_ids.add(t)
    assignments.sort(key=lambda a: a.task_id)

    # Step 4: explain every candidate task that was left out.
    for t in candidates:
        if t in planned_ids:
            continue
        missing = [
            d for d in tasks_by_id[t].depends_on if d not in already_planned and d not in planned_ids
        ]
        if missing:
            unplanned[t] = UnplannedTask(
                task_id=t,
                reason="dependency_not_planned",
                message=f"Depends on task {missing[0]}, which is not planned in this sprint or earlier.",
            )
        else:
            free = max(capacity[m] - used[m] for m in candidates[t])
            unplanned[t] = UnplannedTask(
                task_id=t,
                reason="not_enough_capacity",
                message=(
                    f"Needs {_fmt(cost[t])} hours, but suitable members only have {_fmt(free)} hours "
                    "left after the planned work."
                ),
            )

    return PlanResponse(
        status="optimal" if status == cp_model.OPTIMAL else "feasible",
        assignments=assignments,
        unplanned=[unplanned[t] for t in sorted(unplanned)],
        member_load=[
            MemberLoad(
                member_id=m.id,
                planned_hours=used[m.id] / SCALE,
                available_hours=m.available_hours,
            )
            for m in members
        ],
    )