import { type FormEvent, useState } from "react";
import { errorMessage, type Member, type MemberInput, type Skill } from "../api";

type Props = {
  skills: Skill[];
  /** The member being edited. Leave it out to add a new member. */
  member?: Member;
  onSubmit: (input: MemberInput) => Promise<void>;
  onCancel?: () => void;
};

/** One form for both adding and editing a member, so the two can never drift apart. */
export function MemberForm({ skills, member, onSubmit, onCancel }: Props) {
  const [name, setName] = useState(member?.name ?? "");
  // Kept as text while typing, so the field can be empty without turning into 0.
  const [weeklyHours, setWeeklyHours] = useState(member ? String(member.weeklyHours) : "40");
  const [skillIds, setSkillIds] = useState<number[]>(member?.skills.map((s) => s.id) ?? []);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function toggleSkill(id: number) {
    setSkillIds((ids) => (ids.includes(id) ? ids.filter((i) => i !== id) : [...ids, id]));
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await onSubmit({ name, weeklyHours: Number(weeklyHours), skillIds });
      if (!member) {
        // Added: empty the form for the next person.
        setName("");
        setWeeklyHours("40");
        setSkillIds([]);
      }
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="member-form" onSubmit={handleSubmit}>
      <label>
        Name
        <input value={name} onChange={(e) => setName(e.target.value)} required maxLength={100} />
      </label>
      <label>
        Hours per week
        <input
          type="number"
          min={0}
          max={168}
          step={0.5}
          value={weeklyHours}
          onChange={(e) => setWeeklyHours(e.target.value)}
          required
        />
      </label>
      <fieldset>
        <legend>Skills</legend>
        {skills.length === 0 && <p className="muted">No skills yet. Add one below.</p>}
        {skills.map((skill) => (
          <label key={skill.id} className="check">
            <input
              type="checkbox"
              checked={skillIds.includes(skill.id)}
              onChange={() => toggleSkill(skill.id)}
            />
            {skill.name}
          </label>
        ))}
      </fieldset>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <div className="actions">
        <button type="submit" disabled={saving}>
          {saving ? "Saving…" : member ? "Save" : "Add member"}
        </button>
        {onCancel && (
          <button type="button" className="secondary" onClick={onCancel} disabled={saving}>
            Cancel
          </button>
        )}
      </div>
    </form>
  );
}
