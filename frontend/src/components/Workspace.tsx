import { useState } from "react";
import { api, type User } from "../api";
import { useLoad } from "../useLoad";
import { SprintsPage } from "./SprintsPage";

type Props = {
  user: User;
  onLogout: () => void;
};

/** The app once someone is logged in: their teams, and the sprints of the chosen team. */
export function Workspace({ user, onLogout }: Props) {
  const teams = useLoad("teams", () => api.listTeams());
  const [teamId, setTeamId] = useState<number | null>(null);
  const team = teams.data?.find((t) => t.id === teamId);

  return (
    <>
      <header className="topbar">
        <h1>Agilix</h1>
        <div className="topbar-right">
          {teams.data && teams.data.length > 0 && (
            <label className="team-picker">
              Team
              <select
                value={teamId ?? ""}
                onChange={(e) => setTeamId(e.target.value ? Number(e.target.value) : null)}
              >
                <option value="">Choose a team</option>
                {teams.data.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <span className="muted">{user.email}</span>
          <button type="button" className="secondary" onClick={onLogout}>
            Log out
          </button>
        </div>
      </header>

      <main>
        {teams.loading && <p className="muted">Loading teams…</p>}
        {teams.error && (
          <p className="error" role="alert">
            {teams.error}
          </p>
        )}
        {teams.data?.length === 0 && (
          <p className="muted">No teams yet. Create one through the API first.</p>
        )}
        {/* key: a different team gets a fresh page, so nothing from the last team is left over. */}
        {team ? (
          <SprintsPage key={team.id} team={team} />
        ) : (
          teams.data && teams.data.length > 0 && <p className="muted">Choose a team to see its sprints.</p>
        )}
      </main>
    </>
  );
}
