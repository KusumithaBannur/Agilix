import { type FormEvent, useState } from "react";
import { api, errorMessage, type Team } from "../api";

type Props = {
  onCreated: (team: Team) => void;
  onCancel?: () => void;
};

export function NewTeamForm({ onCreated, onCancel }: Props) {
  const [name, setName] = useState("");
  const [hoursPerPoint, setHoursPerPoint] = useState("2");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    try {
      onCreated(await api.createTeam({ name, hoursPerPoint: Number(hoursPerPoint) }));
    } catch (e) {
      setError(errorMessage(e));
      setSaving(false);
    }
  }

  return (
    <form className="panel new-team" onSubmit={handleSubmit}>
      <h2>New team</h2>
      <label>
        Team name
        <input value={name} onChange={(e) => setName(e.target.value)} required maxLength={100} />
      </label>
      <label>
        Hours per story point
        <input
          type="number"
          min={0.25}
          max={999.99}
          step={0.25}
          value={hoursPerPoint}
          onChange={(e) => setHoursPerPoint(e.target.value)}
          required
        />
      </label>
      <p className="muted">How many hours one story point takes this team. Used to fit tasks into each person's time.</p>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <div className="actions">
        <button type="submit" disabled={saving}>
          {saving ? "Creating…" : "Create team"}
        </button>
        {onCancel && (
          <button type="button" className="secondary" onClick={onCancel}>
            Cancel
          </button>
        )}
      </div>
    </form>
  );
}
