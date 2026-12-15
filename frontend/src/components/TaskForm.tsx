import { type FormEvent, useState } from "react";
import { errorMessage, type Skill, type StoryPointSuggestion, type Task, type TaskInput } from "../api";
import { PRIORITY_LABELS } from "../priority";

type Props = {
  skills: Skill[];
  /** All tasks of the team, to choose dependencies from. */
  tasks: Task[];
  /** The task being edited. Leave it out to add a new task. */
  task?: Task;
  onSubmit: (input: TaskInput) => Promise<void>;
  /** Asks the story point model for a suggestion, from the title and description. */
  onSuggest: (title: string, description: string | null) => Promise<StoryPointSuggestion>;
  onCancel?: () => void;
};

/** One form for both adding and editing a task. Empty optional fields are sent as null. */
export function TaskForm({ skills, tasks, task, onSubmit, onSuggest, onCancel }: Props) {
  const [title, setTitle] = useState(task?.title ?? "");
  const [description, setDescription] = useState(task?.description ?? "");
  const [priority, setPriority] = useState(String(task?.priority ?? 2));
  // Inputs hold text; "" means "not set".
  const [storyPoints, setStoryPoints] = useState(task?.storyPoints ? String(task.storyPoints) : "");
  const [deadline, setDeadline] = useState(task?.deadline ?? "");
  const [skillId, setSkillId] = useState(task?.requiredSkillId ? String(task.requiredSkillId) : "");
  const [dependsOn, setDependsOn] = useState<number[]>(task?.dependsOn ?? []);
  const [saving, setSaving] = useState(false);
  const [suggesting, setSuggesting] = useState(false);
  // Where the last suggestion came from, shown under the button until the points are changed.
  const [suggestedBasis, setSuggestedBasis] = useState<StoryPointSuggestion["basis"] | null>(null);
  const [error, setError] = useState<string | null>(null);

  // A task cannot depend on itself, so it is not offered.
  const otherTasks = tasks.filter((t) => t.id !== task?.id);

  function toggleDependency(id: number) {
    setDependsOn((ids) => (ids.includes(id) ? ids.filter((i) => i !== id) : [...ids, id]));
  }

  // Fills in the story points; the user can still change them before saving.
  async function suggestPoints() {
    setSuggesting(true);
    setError(null);
    try {
      const suggestion = await onSuggest(title.trim(), description.trim() || null);
      setStoryPoints(String(suggestion.storyPoints));
      setSuggestedBasis(suggestion.basis);
    } catch (e) {
      // e.g. "Story point suggestions are not set up yet: the model has not been trained."
      setError(errorMessage(e));
    } finally {
      setSuggesting(false);
    }
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await onSubmit({
        title,
        description: description.trim() || null,
        priority: Number(priority),
        storyPoints: storyPoints ? Number(storyPoints) : null,
        deadline: deadline || null,
        requiredSkillId: skillId ? Number(skillId) : null,
        dependsOn,
      });
      if (!task) {
        // Added: empty the form for the next task.
        setTitle("");
        setDescription("");
        setPriority("2");
        setStoryPoints("");
        setDeadline("");
        setSkillId("");
        setDependsOn([]);
        setSuggestedBasis(null);
      }
    } catch (e) {
      // e.g. "This would create a dependency loop"
      setError(errorMessage(e));
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="member-form" onSubmit={handleSubmit}>
      <label>
        Title
        <input value={title} onChange={(e) => setTitle(e.target.value)} required maxLength={200} />
      </label>
      <label>
        Description
        <textarea
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          rows={3}
          maxLength={5000}
        />
      </label>
      <label>
        Priority
        <select value={priority} onChange={(e) => setPriority(e.target.value)}>
          {Object.entries(PRIORITY_LABELS).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <div className="row">
        <label>
          Story points
          <input
            type="number"
            min={1}
            max={100}
            step={1}
            value={storyPoints}
            onChange={(e) => {
              setStoryPoints(e.target.value);
              setSuggestedBasis(null);
            }}
            placeholder="None"
          />
        </label>
        <label>
          Deadline
          <input type="date" value={deadline} onChange={(e) => setDeadline(e.target.value)} />
        </label>
      </div>
      <div className="suggest">
        <button
          type="button"
          className="secondary"
          onClick={suggestPoints}
          disabled={suggesting || saving || !title.trim()}
        >
          {suggesting ? "Suggesting…" : "Suggest points"}
        </button>
        {suggestedBasis && (
          <p className="muted">
            {suggestedBasis === "team"
              ? "Suggested from the text, on your team's scale. Change it if it looks wrong."
              : "Suggested from the text, on a typical scale: estimate 3 tasks to use your team's own."}
          </p>
        )}
      </div>
      <label>
        Required skill
        <select value={skillId} onChange={(e) => setSkillId(e.target.value)}>
          <option value="">Anyone can do it</option>
          {skills.map((skill) => (
            <option key={skill.id} value={skill.id}>
              {skill.name}
            </option>
          ))}
        </select>
      </label>
      {otherTasks.length > 0 && (
        <fieldset>
          <legend>Must wait for</legend>
          {otherTasks.map((t) => (
            <label key={t.id} className="check">
              <input type="checkbox" checked={dependsOn.includes(t.id)} onChange={() => toggleDependency(t.id)} />
              {t.title}
            </label>
          ))}
        </fieldset>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <div className="actions">
        <button type="submit" disabled={saving}>
          {saving ? "Saving…" : task ? "Save" : "Add task"}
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
