import { type FormEvent, useState } from "react";
import { api, errorMessage, type Leave, type Member } from "../api";

type Props = {
  teamId: number;
  member: Member;
  /** Called after leave is added or removed, so the member list can be loaded again. */
  onChanged: () => void;
};

/** "2026-12-09 → 2026-12-11", or just the date for one day. */
function dateRange(leave: Leave) {
  return leave.startDate === leave.endDate ? leave.startDate : `${leave.startDate} → ${leave.endDate}`;
}

/** A member's leave: the days they are away, which the sprint planner takes off their hours. */
export function MemberLeave({ teamId, member, onChanged }: Props) {
  const [adding, setAdding] = useState(false);
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function closeForm() {
    setAdding(false);
    setStartDate("");
    setEndDate("");
    setError(null);
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault(); // stop the browser from reloading the page
    setSaving(true);
    setError(null);
    try {
      await api.addLeave(teamId, member.id, { startDate, endDate });
      closeForm();
      onChanged();
    } catch (e) {
      // The backend's own message, e.g. "Priya is already on leave on some of these days".
      setError(errorMessage(e));
    } finally {
      setSaving(false);
    }
  }

  async function removeLeave(leave: Leave) {
    setError(null);
    try {
      await api.deleteLeave(teamId, member.id, leave.id);
      onChanged();
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  return (
    <section className="leave" aria-label={`Leave of ${member.name}`}>
      <h4>Leave</h4>
      {member.leaves.length === 0 ? (
        <p className="muted">No leave</p>
      ) : (
        <ul>
          {member.leaves.map((leave) => (
            <li key={leave.id}>
              <span>{dateRange(leave)}</span>
              <button
                type="button"
                className="link"
                aria-label={`Remove leave ${dateRange(leave)} of ${member.name}`}
                onClick={() => removeLeave(leave)}
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}

      {adding ? (
        <form className="leave-form" onSubmit={handleSubmit}>
          <div className="row">
            <label>
              From
              <input
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                required
              />
            </label>
            <label>
              To
              <input
                type="date"
                value={endDate}
                min={startDate || undefined}
                onChange={(e) => setEndDate(e.target.value)}
                required
              />
            </label>
          </div>
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          <div className="actions">
            <button type="submit" disabled={saving}>
              {saving ? "Saving…" : "Save leave"}
            </button>
            <button type="button" className="secondary" onClick={closeForm}>
              Cancel
            </button>
          </div>
        </form>
      ) : (
        <>
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          <button
            type="button"
            className="link"
            aria-label={`Add leave for ${member.name}`}
            onClick={() => setAdding(true)}
          >
            + Add leave
          </button>
        </>
      )}
    </section>
  );
}
