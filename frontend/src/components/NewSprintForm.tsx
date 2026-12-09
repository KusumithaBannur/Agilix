import { type FormEvent, useState } from "react";
import { api, errorMessage, type Sprint } from "../api";

type Props = {
  teamId: number;
  onCreated: (sprint: Sprint) => void;
};

export function NewSprintForm({ teamId, onCreated }: Props) {
  const [name, setName] = useState("");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault(); // stop the browser from reloading the page
    setSaving(true);
    setError(null);
    try {
      const sprint = await api.createSprint(teamId, { name, startDate, endDate });
      setName("");
      setStartDate("");
      setEndDate("");
      onCreated(sprint);
    } catch (e) {
      // The backend's own message, e.g. "This sprint overlaps another sprint of this team".
      setError(errorMessage(e));
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="new-sprint" onSubmit={handleSubmit}>
      <h3>New sprint</h3>
      <label>
        Name
        <input value={name} onChange={(e) => setName(e.target.value)} required />
      </label>
      <label>
        Start
        <input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} required />
      </label>
      <label>
        End
        <input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} required />
      </label>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <button type="submit" disabled={saving}>
        {saving ? "Creating…" : "Create sprint"}
      </button>
    </form>
  );
}