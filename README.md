# Agilix

[![CI](https://github.com/KusumithaBannur/Agilix/actions/workflows/ci.yml/badge.svg)](https://github.com/KusumithaBannur/Agilix/actions/workflows/ci.yml)

An AI-assisted sprint planner for agile teams. A team records its members, their skills and weekly hours, and a backlog of tasks with priorities, deadlines and dependencies. Agilix turns that backlog into a sprint plan that respects capacity, skills and dependencies, and suggests story points with a machine learning model.

> **Status: work in progress.** The backend API, database and automated tests are built. The optimizer, the React screens and the story point model are planned (see [Roadmap](#roadmap)).

## Features

### Built
- **Teams, skills and members**: each member has weekly hours and a set of skills.
- **Task backlog**: title, description, priority (1–4), deadline, story points, required skill.
- **Task dependencies with loop detection**: a depth-first search refuses any dependency that would create a cycle and returns the exact loop (for example `[2, 1, 3, 2]`). A row lock makes this safe when two requests arrive at the same time.
- **Sprints**: each team plans sprints with start and end dates; overlapping sprints in the same team are refused.
- **Input validation** with clear error messages, parameterised SQL, and transactions so that a request is saved completely or not at all.
- **Automated tests** (Vitest + Supertest, written as given / when / then) running in GitHub Actions on every pull request.

### Planned
- Sprint planning with **Google OR-Tools** (CP-SAT) in a Python FastAPI service, explaining which tasks did not fit and why.
- **React** screens for the backlog, team and sprint plan.
- **Story point suggestions** from models trained on real project data, compared against simple baselines.

## Tech stack

| Area | Technology |
|---|---|
| Backend | Node.js 22, Express 5, TypeScript |
| Database | PostgreSQL 18 |
| Validation | Zod |
| Testing | Vitest, Supertest |
| CI | GitHub Actions |
| Planned | Python, FastAPI, OR-Tools, React, XGBoost, Hugging Face |

## Project structure

```
.
├── .github/
│   ├── workflows/ci.yml          # CI: type-check and tests on every pull request
│   └── pull_request_template.md
├── backend/
│   ├── src/
│   │   ├── app.ts                # Express app: routes and error handling
│   │   ├── index.ts              # Starts the server
│   │   ├── db.ts                 # PostgreSQL connection pool
│   │   ├── graph.ts              # Dependency loop detection (depth-first search)
│   │   ├── validation.ts         # Shared input validation helpers
│   │   └── routes/               # teams, skills, members, tasks, sprints
│   └── tests/                    # API and unit tests
└── database/
    └── schema.sql                # Tables and constraints
```

## Getting started

### Prerequisites
- Node.js 22
- PostgreSQL 18

### 1. Create the database and the app user

Open `psql` as the `postgres` admin user and run:

```sql
CREATE DATABASE sprintplanner;
\c sprintplanner
\i 'path/to/Agilix/database/schema.sql'
CREATE ROLE sprintplanner LOGIN PASSWORD 'choose_a_password';
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO sprintplanner;
```

The app connects as `sprintplanner`, which can read and write data but cannot change or drop tables.

### 2. Configure the backend

```bash
cd backend
cp .env.example .env      # on Windows PowerShell: Copy-Item .env.example .env
```

Edit `.env` and set `DB_PASSWORD` to the password you chose. `.env` is ignored by Git and must never be committed.

### 3. Install and run

```bash
npm ci
npm run dev
```

The API runs on `http://localhost:3000`. Check it with `GET /api/health`.

## API

All request and response bodies are JSON.

| Method | Endpoint | Description |
|---|---|---|
| GET | `/api/health` | Server and database status |
| POST | `/api/teams` | Create a team (`name`, `hoursPerPoint`) |
| GET | `/api/teams` | List teams |
| GET | `/api/teams/:id` | Get one team |
| POST | `/api/skills` | Create a skill (`name`) |
| GET | `/api/skills` | List skills |
| POST | `/api/teams/:teamId/members` | Add a member (`name`, `weeklyHours`, `skillIds`) |
| GET | `/api/teams/:teamId/members` | List a team's members with their skills |
| POST | `/api/teams/:teamId/tasks` | Create a task (`title`, `priority`, optional `description`, `deadline`, `storyPoints`, `requiredSkillId`, `dependsOn`) |
| GET | `/api/teams/:teamId/tasks` | List tasks by priority |
| POST | `/api/teams/:teamId/tasks/:taskId/dependencies` | Add a dependency (`dependsOnTaskId`); refused with 409 if it would create a loop |
| DELETE | `/api/teams/:teamId/tasks/:taskId/dependencies/:dependsOnTaskId` | Remove a dependency |
| POST | `/api/teams/:teamId/sprints` | Create a sprint (`name`, `startDate`, `endDate`); refused with 409 if it overlaps another sprint of the team |
| GET | `/api/teams/:teamId/sprints` | List a team's sprints by start date |

Example:

```bash
curl -X POST http://localhost:3000/api/teams \
  -H "Content-Type: application/json" \
  -d '{"name": "Alpha", "hoursPerPoint": 2}'
```

Errors use these status codes: `400` invalid input, `404` not found, `409` conflict (duplicate name, dependency loop or overlapping sprint), `500` unexpected error.

## Testing

The tests use a separate database, so they never touch your real data. They refuse to run unless the database name ends in `_test`.

1. Create `sprintplanner_test` the same way as in step 1 (same schema, same `GRANT`).
2. Copy `.env` to `.env.test` and change `DB_NAME` to `sprintplanner_test`.
3. Run:

```bash
npm test
```

In CI, GitHub Actions starts a temporary PostgreSQL, creates the tables and runs the same tests on every pull request.

## Development workflow

- `main` always passes CI. Changes go through a branch and a pull request.
- Branch names describe the change: `feature/…`, `fix/…`, `ci/…`, `docs/…`.
- Every pull request explains what changed, why, and how it was tested.

## Roadmap

- [x] Database schema
- [x] Teams, skills and members API
- [x] Tasks and dependency loop detection
- [x] Automated API tests
- [x] Continuous integration
- [x] Sprints API
- [ ] Sprint optimizer (Python, FastAPI, OR-Tools)
- [ ] Save and explain sprint plans
- [ ] React frontend
- [ ] Story point prediction (baselines, TF-IDF + XGBoost, DistilBERT)