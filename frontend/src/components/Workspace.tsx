import { useState } from "react";
import { api, type User } from "../api";
import { useLoad } from "../useLoad";
import { BacklogPage } from "./BacklogPage";
import { NewTeamForm } from "./NewTeamForm";
import { SprintsPage } from "./SprintsPage";
import { TeamPage } from "./TeamPage";

type Props = {
  user: User;
  onLogout: () => void;
};

type View = "sprints" | "backlog" | "team";

/** The app once someone is logged in: their teams, and the sprints, tasks or people of the chosen team. */
export function Workspace({ user, onLogout }: Props) {
  const teams = useLoad("teams", () => api.listTeams());
  const [teamId, setTeamId] = useState<number | null>(null);
  const [view, setView] = useState<View>("sprints");
  const [creatingTeam, setCreatingTeam] = useState(false);
  const team = teams.data?.find((t) => t.id === teamId);
  const noTeams = teams.data?.length === 0;

  return (
    <>
      <header className="topbar">
        <h1>Agilix</h1>
        <div className="topbar-right">
          {teams.data && teams.data.length > 0 && (
            <>
              <label className="team-picker">
                Team
                <select
                  value={teamId ?? ""}
                  onChange={(e) => {
                    setTeamId(e.target.value ? Number(e.target.value) : null);
                    setCreatingTeam(false);
                  }}
                >
                  <option value="">Choose a team</option>
                  {teams.data.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
              </label>
              <button type="button" className="secondary" onClick={() => setCreatingTeam(true)}>
                New team
              </button>
            </>
          )}
          <span className="muted">{user.email}</span>
          <button type="button" className="secondary" onClick={onLogout}>
            Log out
          </button>
        </div>
      </header>

      <main>
        {teams.loading && !teams.data && <p className="muted">Loading teams…</p>}
        {teams.error && (
          <p className="error" role="alert">
            {teams.error}
          </p>
        )}

        {noTeams || creatingTeam ? (
          <div className="new-team-wrapper">
            {noTeams && <p className="muted">No teams yet. Create your first team to get started.</p>}
            <NewTeamForm
              onCreated={(created) => {
                teams.reload();
                setTeamId(created.id);
                setCreatingTeam(false);
                setView("team"); // a new team has nobody in it yet: add people first
              }}
              onCancel={noTeams ? undefined : () => setCreatingTeam(false)}
            />
          </div>
        ) : team ? (
          <>
            <nav className="tabs" aria-label="Team pages">
              <button type="button" aria-pressed={view === "sprints"} onClick={() => setView("sprints")}>
                Sprints
              </button>
              <button type="button" aria-pressed={view === "backlog"} onClick={() => setView("backlog")}>
                Backlog
              </button>
              <button type="button" aria-pressed={view === "team"} onClick={() => setView("team")}>
                Team
              </button>
            </nav>
            {/* key: a different team gets a fresh page, so nothing from the last team is left over. */}
            {view === "sprints" && <SprintsPage key={team.id} team={team} />}
            {view === "backlog" && <BacklogPage key={team.id} team={team} />}
            {view === "team" && <TeamPage key={team.id} team={team} />}
          </>
        ) : (
          teams.data && teams.data.length > 0 && <p className="muted">Choose a team to see its sprints.</p>
        )}
      </main>
    </>
  );
}
