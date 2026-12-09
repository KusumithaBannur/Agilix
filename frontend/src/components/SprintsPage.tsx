import { useState } from "react";
import { api, type Team } from "../api";
import { useLoad } from "../useLoad";
import { NewSprintForm } from "./NewSprintForm";
import { SprintPlan } from "./SprintPlan";

export function SprintsPage({ team }: { team: Team }) {
  const sprints = useLoad(`teams/${team.id}/sprints`, () => api.listSprints(team.id));
  const [sprintId, setSprintId] = useState<number | null>(null);
  const sprint = sprints.data?.find((s) => s.id === sprintId);

  return (
    <div className="layout">
      <aside className="panel">
        <h2>Sprints</h2>
        {sprints.loading && !sprints.data && <p className="muted">Loading…</p>}
        {sprints.error && (
          <p className="error" role="alert">
            {sprints.error}
          </p>
        )}
        {sprints.data?.length === 0 && <p className="muted">No sprints yet.</p>}
        <ul className="sprint-list">
          {sprints.data?.map((s) => (
            <li key={s.id}>
              <button
                type="button"
                className="sprint-button"
                aria-pressed={s.id === sprintId}
                onClick={() => setSprintId(s.id)}
              >
                <strong>{s.name}</strong>
                <span className="muted">
                  {s.startDate} → {s.endDate}
                </span>
              </button>
            </li>
          ))}
        </ul>
        <NewSprintForm
          teamId={team.id}
          onCreated={(created) => {
            sprints.reload();
            setSprintId(created.id);
          }}
        />
      </aside>

      <section className="content">
        {sprint ? (
          <SprintPlan key={sprint.id} team={team} sprint={sprint} />
        ) : (
          <p className="muted">Choose a sprint to see its plan.</p>
        )}
      </section>
    </div>
  );
}