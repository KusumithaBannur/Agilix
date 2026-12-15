import { useState } from "react";
import { api, errorMessage, type Task, type TaskInput, type Team } from "../api";
import { useLoad } from "../useLoad";
import { PRIORITY_LABELS } from "../priority";
import { TaskForm } from "./TaskForm";

/** The team's tasks: add, edit (including story points) and delete them. */
export function BacklogPage({ team }: { team: Team }) {
  const tasks = useLoad(`teams/${team.id}/tasks`, () => api.listTasks(team.id));
  const skills = useLoad("skills", () => api.listSkills());
  const [editingId, setEditingId] = useState<number | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const taskList = tasks.data ?? [];
  const skillList = skills.data ?? [];
  const titleOf = (id: number) => taskList.find((t) => t.id === id)?.title ?? `task ${id}`;
  const skillName = (id: number) => skillList.find((s) => s.id === id)?.name ?? "a skill";
  const unestimated = taskList.filter((t) => t.storyPoints === null).length;

  async function addTask(input: TaskInput) {
    await api.createTask(team.id, input);
    tasks.reload();
  }

  async function saveTask(task: Task, input: TaskInput) {
    await api.updateTask(team.id, task.id, input);
    setEditingId(null);
    tasks.reload();
  }

  function suggest(title: string, description: string | null) {
    return api.estimateStoryPoints(team.id, { title, description });
  }

  async function deleteTask(task: Task) {
    const sure = window.confirm(
      `Delete "${task.title}"? It is also taken out of sprint plans, and tasks that wait for it stop waiting.`,
    );
    if (!sure) {
      return;
    }
    setDeleteError(null);
    try {
      await api.deleteTask(team.id, task.id);
      if (editingId === task.id) setEditingId(null);
      tasks.reload();
    } catch (e) {
      setDeleteError(errorMessage(e));
    }
  }

  return (
    <div className="layout">
      <aside className="panel">
        <h2>Add task</h2>
        <TaskForm skills={skillList} tasks={taskList} onSubmit={addTask} onSuggest={suggest} />
      </aside>

      <section className="content">
        <div className="plan-header">
          <div>
            <h2>Backlog</h2>
            <p className="muted">
              {taskList.length} {taskList.length === 1 ? "task" : "tasks"}
              {unestimated > 0 && ` · ${unestimated} without story points (the planner leaves these out)`}
            </p>
          </div>
        </div>

        {deleteError && (
          <p className="error" role="alert">
            {deleteError}
          </p>
        )}
        {tasks.loading && !tasks.data && <p className="muted">Loading…</p>}
        {tasks.error && (
          <p className="error" role="alert">
            {tasks.error}
          </p>
        )}
        {tasks.data?.length === 0 && <p className="muted">No tasks yet. Add the first one on the left.</p>}

        <ul className="task-list">
          {taskList.map((task) => (
            <li key={task.id} className="member-card" aria-label={task.title}>
              {editingId === task.id ? (
                <TaskForm
                  skills={skillList}
                  tasks={taskList}
                  task={task}
                  onSubmit={(input) => saveTask(task, input)}
                  onSuggest={suggest}
                  onCancel={() => setEditingId(null)}
                />
              ) : (
                <>
                  <header>
                    <h3>{task.title}</h3>
                    {task.storyPoints === null ? (
                      <span className="badge">No estimate</span>
                    ) : (
                      <span className="muted">
                        {task.storyPoints} {task.storyPoints === 1 ? "point" : "points"}
                      </span>
                    )}
                  </header>
                  {task.description && <p className="description">{task.description}</p>}
                  <p className="chips">
                    <span className="chip">Priority {PRIORITY_LABELS[task.priority]}</span>
                    {task.requiredSkillId !== null && <span className="chip">Needs {skillName(task.requiredSkillId)}</span>}
                    {task.deadline && <span className="chip">Due {task.deadline}</span>}
                  </p>
                  {task.dependsOn.length > 0 && (
                    <p className="muted">Waits for: {task.dependsOn.map(titleOf).join(", ")}</p>
                  )}
                  <div className="actions">
                    <button
                      type="button"
                      className="secondary"
                      aria-label={`Edit ${task.title}`}
                      onClick={() => setEditingId(task.id)}
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      className="danger"
                      aria-label={`Delete ${task.title}`}
                      onClick={() => deleteTask(task)}
                    >
                      Delete
                    </button>
                  </div>
                </>
              )}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
