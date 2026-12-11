import { type FormEvent, useState } from "react";
import { api, errorMessage, type Skill } from "../api";

export function NewSkillForm({ onCreated }: { onCreated: (skill: Skill) => void }) {
  const [name, setName] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const skill = await api.createSkill(name);
      setName("");
      onCreated(skill);
    } catch (e) {
      // e.g. "You already have a skill with this name"
      setError(errorMessage(e));
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="inline-form" onSubmit={handleSubmit}>
      <label>
        New skill
        <input value={name} onChange={(e) => setName(e.target.value)} required maxLength={50} />
      </label>
      <button type="submit" className="secondary" disabled={saving}>
        {saving ? "Adding…" : "Add skill"}
      </button>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </form>
  );
}
