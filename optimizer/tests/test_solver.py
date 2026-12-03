import random

from models import PlanRequest
from solver import plan_sprint

SPRINT = {"startDate": "2026-12-01", "endDate": "2026-12-14"}


def make_request(members, tasks, hours_per_point=2, already_planned=()):
    return PlanRequest.model_validate(
        {
            "hoursPerPoint": hours_per_point,
            "sprint": SPRINT,
            "members": members,
            "tasks": tasks,
            "alreadyPlannedTaskIds": list(already_planned),
        }
    )


def planned_ids(plan):
    return {a.task_id for a in plan.assignments}


def owner(plan, task_id):
    return next(a.member_id for a in plan.assignments if a.task_id == task_id)


def reason(plan, task_id):
    return next(u.reason for u in plan.unplanned if u.task_id == task_id)


def test_gives_a_task_to_the_only_member_with_the_required_skill():
    # Given only member 2 knows skill 7
    members = [
        {"id": 1, "availableHours": 40, "skillIds": []},
        {"id": 2, "availableHours": 40, "skillIds": [7]},
    ]
    tasks = [{"id": 1, "priority": 1, "storyPoints": 5, "requiredSkillId": 7}]

    # When we plan
    plan = plan_sprint(make_request(members, tasks))

    # Then member 2 gets it, and it takes points x hours per point
    assert owner(plan, 1) == 2
    assert plan.assignments[0].hours == 10


def test_never_gives_anyone_more_hours_than_they_have():
    # Given 10 tasks of 10 hours each but only 35 hours in the team
    members = [{"id": 1, "availableHours": 20}, {"id": 2, "availableHours": 15}]
    tasks = [{"id": i, "priority": 2, "storyPoints": 5} for i in range(1, 11)]

    plan = plan_sprint(make_request(members, tasks))

    # Then member 1 gets at most 2 tasks and member 2 at most 1
    for load in plan.member_load:
        assert load.planned_hours <= load.available_hours
    assert len(plan.assignments) == 3


def test_prefers_one_higher_priority_task_over_two_lower_priority_ones():
    # Given 10 hours, and either one priority-1 task (10 h) or two priority-2 tasks (4 h each),
    # so both priority-2 tasks together would fit in place of the priority-1 task
    members = [{"id": 1, "availableHours": 10}]
    tasks = [
        {"id": 1, "priority": 1, "storyPoints": 5},
        {"id": 2, "priority": 2, "storyPoints": 2},
        {"id": 3, "priority": 2, "storyPoints": 2},
    ]

    plan = plan_sprint(make_request(members, tasks))

    # Then the priority-1 task wins
    assert planned_ids(plan) == {1}
    assert reason(plan, 2) == "not_enough_capacity"


def test_a_deadline_inside_the_sprint_breaks_a_tie_between_equal_priorities():
    # Given room for only one of two equal tasks, one of them due during this sprint.
    # Try it both ways round, so the right answer cannot come from luck.
    members = [{"id": 1, "availableHours": 10}]
    for due_soon, due_later in [(1, 2), (2, 1)]:
        tasks = [
            {"id": due_soon, "priority": 2, "storyPoints": 5, "deadline": "2026-12-10"},
            {"id": due_later, "priority": 2, "storyPoints": 5, "deadline": "2027-03-01"},
        ]

        plan = plan_sprint(make_request(members, tasks))

        # Then the one due during the sprint is planned
        assert planned_ids(plan) == {due_soon}


def test_plans_a_task_together_with_the_task_it_depends_on():
    members = [{"id": 1, "availableHours": 40}]
    tasks = [
        {"id": 1, "priority": 3, "storyPoints": 3},
        {"id": 2, "priority": 1, "storyPoints": 3, "dependsOn": [1]},
    ]

    plan = plan_sprint(make_request(members, tasks))

    assert planned_ids(plan) == {1, 2}


def test_leaves_out_a_task_whose_dependency_cannot_be_planned():
    # Given task 2 depends on task 1, which has no story points
    members = [{"id": 1, "availableHours": 40}]
    tasks = [
        {"id": 1, "priority": 1},
        {"id": 2, "priority": 1, "storyPoints": 3, "dependsOn": [1]},
    ]

    plan = plan_sprint(make_request(members, tasks))

    # Then task 2 waits, and the reason names task 1
    assert planned_ids(plan) == set()
    assert reason(plan, 1) == "no_story_points"
    assert reason(plan, 2) == "dependency_not_planned"
    assert "task 1" in next(u.message for u in plan.unplanned if u.task_id == 2)


def test_plans_a_lower_priority_dependency_first_when_only_one_task_fits():
    # Given room for only one task, and urgent task 2 depends on low-priority task 1
    members = [{"id": 1, "availableHours": 10}]
    tasks = [
        {"id": 1, "priority": 4, "storyPoints": 5},
        {"id": 2, "priority": 1, "storyPoints": 5, "dependsOn": [1]},
    ]

    plan = plan_sprint(make_request(members, tasks))

    # Then task 1 is planned (task 2 cannot start without it), and task 2 waits for capacity
    assert planned_ids(plan) == {1}
    assert reason(plan, 2) == "not_enough_capacity"


def test_a_dependency_planned_in_an_earlier_sprint_counts_as_done():
    # Given task 1 was planned in the previous sprint and is not sent again
    members = [{"id": 1, "availableHours": 40}]
    tasks = [{"id": 2, "priority": 1, "storyPoints": 3, "dependsOn": [1]}]

    plan = plan_sprint(make_request(members, tasks, already_planned=[1]))

    assert planned_ids(plan) == {2}


def test_explains_every_reason_a_task_was_left_out():
    members = [
        {"id": 1, "availableHours": 20, "skillIds": [1]},
        {"id": 2, "availableHours": 10, "skillIds": []},
    ]
    tasks = [
        {"id": 1, "priority": 1, "storyPoints": 10},  # 20 h: fills member 1
        {"id": 2, "priority": 1},  # no story points
        {"id": 3, "priority": 1, "storyPoints": 1, "requiredSkillId": 99},  # nobody has skill 99
        {"id": 4, "priority": 1, "storyPoints": 50},  # 100 h: bigger than anyone's capacity
        {"id": 5, "priority": 4, "storyPoints": 8},  # 16 h: fits nobody once task 1 is planned
    ]

    plan = plan_sprint(make_request(members, tasks))

    assert planned_ids(plan) == {1}
    assert reason(plan, 2) == "no_story_points"
    assert reason(plan, 3) == "no_member_with_skill"
    assert reason(plan, 4) == "too_big"
    assert reason(plan, 5) == "not_enough_capacity"
    too_big = next(u.message for u in plan.unplanned if u.task_id == 4)
    assert "100 hours" in too_big and "20 hours" in too_big


def test_shares_work_so_nobody_is_overloaded_when_others_are_free():
    # Given two equal members and two equal tasks
    members = [{"id": 1, "availableHours": 20}, {"id": 2, "availableHours": 20}]
    tasks = [
        {"id": 1, "priority": 2, "storyPoints": 5},
        {"id": 2, "priority": 2, "storyPoints": 5},
    ]

    plan = plan_sprint(make_request(members, tasks))

    # Then each member gets one task instead of one member doing both
    assert planned_ids(plan) == {1, 2}
    assert owner(plan, 1) != owner(plan, 2)


def test_handles_fractional_hours_exactly():
    # Given 2.5 hours per point: three 5-point tasks need exactly 37.5 hours
    members = [{"id": 1, "availableHours": 37.5}]
    tasks = [{"id": i, "priority": 2, "storyPoints": 5} for i in (1, 2, 3)]

    plan = plan_sprint(make_request(members, tasks, hours_per_point=2.5))

    assert planned_ids(plan) == {1, 2, 3}
    assert plan.member_load[0].planned_hours == 37.5


def test_an_empty_backlog_gives_an_empty_plan():
    plan = plan_sprint(make_request([{"id": 1, "availableHours": 40}], []))

    assert plan.status == "optimal"
    assert plan.assignments == []
    assert plan.unplanned == []


def test_random_backlogs_always_give_a_valid_plan():
    # For many random teams and backlogs, check the rules hold every time.
    rng = random.Random(42)
    for _ in range(25):
        members = [
            {"id": m, "availableHours": rng.choice([0, 10, 20, 40]), "skillIds": rng.sample([1, 2, 3], rng.randint(0, 2))}
            for m in range(1, rng.randint(1, 4) + 1)
        ]
        tasks = []
        for t in range(1, rng.randint(1, 15) + 1):
            task = {"id": t, "priority": rng.randint(1, 4)}
            if rng.random() < 0.9:
                task["storyPoints"] = rng.choice([1, 2, 3, 5, 8])
            if rng.random() < 0.3:
                task["requiredSkillId"] = rng.randint(1, 3)
            if t > 1 and rng.random() < 0.3:
                task["dependsOn"] = [rng.randint(1, t - 1)]  # only earlier tasks, so no loops
            tasks.append(task)

        plan = plan_sprint(make_request(members, tasks))

        by_id = {t["id"]: t for t in tasks}
        members_by_id = {m["id"]: m for m in members}
        planned = planned_ids(plan)
        # Every task is either planned once or explained once.
        assert sorted([a.task_id for a in plan.assignments] + [u.task_id for u in plan.unplanned]) == sorted(by_id)
        for a in plan.assignments:
            task = by_id[a.task_id]
            # Skills are respected.
            if "requiredSkillId" in task:
                assert task["requiredSkillId"] in members_by_id[a.member_id]["skillIds"]
            # Dependencies are planned too.
            for d in task.get("dependsOn", []):
                assert d in planned
        # Capacity is respected.
        for load in plan.member_load:
            assert load.planned_hours <= load.available_hours