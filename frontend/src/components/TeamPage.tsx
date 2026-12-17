import { useState } from "react";
import { api, errorMessage, type Member, type MemberInput, type Team } from "../api";
import { useLoad } from "../useLoad";
import { MemberForm } from "./MemberForm";
import { MemberLeave } from "./MemberLeave";
import { NewSkillForm } from "./NewSkillForm";

/** The people in a team: add, edit and remove them, and add skills. */
export function TeamPage({ team }: { team: Team }) {
  const members = useLoad(`teams/${team.id}/members`, () => api.listMembers(team.id));
  const skills = useLoad("skills", () => api.listSkills());
  // Which member is being edited, if any. Only one at a time.
  const [editingId, setEditingId] = useState<number | null>(null);
  const [removeError, setRemoveError] = useState<string | null>(null);

  async function addMember(input: MemberInput) {
    await api.createMember(team.id, input);
    members.reload();
  }

  async function saveMember(member: Member, input: MemberInput) {
    await api.updateMember(team.id, member.id, input);
    setEditingId(null);
    members.reload();
  }

  async function removeMember(member: Member) {
    // Removing cannot be undone, so ask first and say what else changes.
    const sure = window.confirm(
      `Remove ${member.name} from ${team.name}? Tasks planned for them go back to the backlog.`,
    );
    if (!sure) {
      return;
    }
    setRemoveError(null);
    try {
      await api.deleteMember(team.id, member.id);
      if (editingId === member.id) setEditingId(null);
      members.reload();
    } catch (e) {
      setRemoveError(errorMessage(e));
    }
  }

  const skillList = skills.data ?? [];

  return (
    <div className="layout">
      <aside className="panel">
        <h2>Add member</h2>
        <MemberForm skills={skillList} onSubmit={addMember} />

        <div className="skills-section">
          <h3>Skills</h3>
          {skills.error && (
            <p className="error" role="alert">
              {skills.error}
            </p>
          )}
          <NewSkillForm onCreated={() => skills.reload()} />
        </div>
      </aside>

      <section className="content">
        <div className="plan-header">
          <div>
            <h2>{team.name}</h2>
            <p className="muted">{team.hoursPerPoint} hours per story point</p>
          </div>
        </div>

        {removeError && (
          <p className="error" role="alert">
            {removeError}
          </p>
        )}
        {members.loading && !members.data && <p className="muted">Loading…</p>}
        {members.error && (
          <p className="error" role="alert">
            {members.error}
          </p>
        )}
        {members.data?.length === 0 && <p className="muted">No members yet. Add the first one on the left.</p>}

        <ul className="member-list">
          {members.data?.map((member) => (
            <li key={member.id} className="member-card" aria-label={member.name}>
              {editingId === member.id ? (
                <MemberForm
                  skills={skillList}
                  member={member}
                  onSubmit={(input) => saveMember(member, input)}
                  onCancel={() => setEditingId(null)}
                />
              ) : (
                <>
                  <header>
                    <h3>{member.name}</h3>
                    <span className="muted">{member.weeklyHours} h/week</span>
                  </header>
                  <p className="chips">
                    {member.skills.length === 0 && <span className="muted">No skills</span>}
                    {member.skills.map((skill) => (
                      <span key={skill.id} className="chip">
                        {skill.name}
                      </span>
                    ))}
                  </p>
                  <MemberLeave teamId={team.id} member={member} onChanged={() => members.reload()} />
                  <div className="actions">
                    <button
                      type="button"
                      className="secondary"
                      aria-label={`Edit ${member.name}`}
                      onClick={() => setEditingId(member.id)}
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      className="danger"
                      aria-label={`Remove ${member.name}`}
                      onClick={() => removeMember(member)}
                    >
                      Remove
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
