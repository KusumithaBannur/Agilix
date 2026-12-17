import { useState } from "react";
import { api, errorMessage, type PlanResult, type Sprint, type Team } from "../api";
import { useLoad } from "../useLoad";

// Short labels for the optimizer's reasons. The full message is shown next to them.
const REASON_LABELS: Record<string, string> = {
  no_story_points: "No estimate",
  no_member_with_skill: "Missing skill",
  too_big: "Too big",
  dependency_not_planned: "Waiting on another task",
  not_enough_capacity: "No time left",
};

type Props = {
  team: Team;
  sprint: Sprint;
};

export function SprintPlan({ team, sprint }: Props) {
  const saved = useLoad(`teams/${team.id}/sprints/${sprint.id}/plan`, () =>
    api.getPlan(team.id, sprint.id),
  );
  // The latest answer from "Plan sprint". Only this one says why tasks were left out.
  const [result, setResult] = useState<PlanResult | null>(null);
  const [planning, setPlanning] = useState(false);
  const [planError, setPlanError] = useState<string | null>(null);

  async function handlePlan() {
    setPlanning(true);
    setPlanError(null);
    try {
      const plan = await api.planSprint(team.id, sprint.id);
      setResult(plan);
      saved.setData(plan);
    } catch (e) {
      // The saved plan stays on screen: the backend keeps it when planning fails.
      setPlanError(errorMessage(e));
    } finally {
      setPlanning(false);
    }
  }

  const plan = saved.data;
  const hasPlan = (plan?.assignments.length ?? 0) > 0;

  return (
    <div>
      <div className="plan-header">
        <div>
          <h2>{sprint.name}</h2>
          <p className="muted">
            {sprint.startDate} → {sprint.endDate}
          </p>
        </div>
        <button type="button" onClick={handlePlan} disabled={planning || saved.loading}>
          {planning ? "Planning…" : hasPlan ? "Plan again" : "Plan sprint"}
        </button>
      </div>

      {planError && (
        <p className="error" role="alert">
          {planError}
        </p>
      )}
      {saved.loading && !plan && <p className="muted">Loading the plan…</p>}
      {saved.error && (
        <p className="error" role="alert">
          {saved.error}
        </p>
      )}

      {plan && (
        <>
          {!hasPlan && !result && <p className="muted">Not planned yet.</p>}

          <div className="members">
            {plan.memberLoad.map((load) => {
              const tasks = plan.assignments.filter((a) => a.memberId === load.memberId);
              const percent =
                load.availableHours > 0 ? Math.round((load.plannedHours / load.availableHours) * 100) : 0;
              return (
                <article key={load.memberId} className="member-card" aria-label={load.memberName}>
                  <header>
                    <h3>{load.memberName}</h3>
                    <span className="muted">
                      {load.plannedHours} of {load.availableHours} h ({percent}%)
                    </span>
                  </header>
                  {load.leaveDays > 0 && (
                    <p className="muted">
                      On leave {load.leaveDays} working {load.leaveDays === 1 ? "day" : "days"}
                    </p>
                  )}
                  <div className="bar" aria-hidden="true">
                    <div style={{ width: `${Math.min(percent, 100)}%` }} />
                  </div>
                  {tasks.length === 0 ? (
                    <p className="muted">No tasks</p>
                  ) : (
                    <ul>
                      {tasks.map((a) => (
                        <li key={a.taskId}>
                          <span>{a.taskTitle}</span>
                          <span className="muted">{a.hours} h</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </article>
              );
            })}
          </div>

          {result && result.unplanned.length > 0 && (
            <section className="unplanned" aria-label="Not planned">
              <h3>Not planned</h3>
              <ul>
                {result.unplanned.map((u) => (
                  <li key={u.taskId}>
                    <strong>{u.taskTitle}</strong>
                    <span className="badge">{REASON_LABELS[u.reason] ?? u.reason}</span>
                    <p className="muted">{u.message}</p>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {!result && hasPlan && (
            <p className="muted">Plan again to see why other tasks were left out.</p>
          )}
        </>
      )}
    </div>
  );
}