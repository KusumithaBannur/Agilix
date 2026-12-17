# Agilix

[![CI](https://github.com/KusumithaBannur/Agilix/actions/workflows/ci.yml/badge.svg)](https://github.com/KusumithaBannur/Agilix/actions/workflows/ci.yml)

An AI-assisted sprint planner for agile teams. A team records its members, their skills, weekly hours and leave, and a backlog of tasks with priorities, deadlines and dependencies. Agilix turns that backlog into a sprint plan that respects capacity, skills and dependencies, and suggests story points with a machine learning model.

> **Status: work in progress.** The backend API, database, sprint optimizer, saved sprint plans, accounts and login, the sprint plan, backlog and team screens, story point suggestions, automated tests, a Docker Compose setup, continuous delivery of Docker images, structured request logging and member leave are built. A stronger story point model is planned (see [Roadmap](#roadmap)).

## Features

### Built
- **Accounts and login**: register and log in with an email and password. Passwords are stored only as salted scrypt hashes. A signed JWT in an httpOnly, SameSite=Strict cookie keeps you logged in for 24 hours. Every team and skill belongs to one user: other users' teams answer `404`, exactly like teams that do not exist.
- **Teams, skills and members**: each member has weekly hours and a set of skills.
- **Task backlog**: title, description, priority (1–4), deadline, story points, required skill.
- **Task dependencies with loop detection**: a depth-first search refuses any dependency that would create a cycle and returns the exact loop (for example `[2, 1, 3, 2]`). A row lock makes this safe when two requests arrive at the same time.
- **Sprints**: each team plans sprints with start and end dates; overlapping sprints in the same team are refused.
- **Sprint optimizer** (Python, FastAPI, Google OR-Tools CP-SAT): chooses which tasks go into a sprint and who does each one, within every member's hours, required skills and task dependencies. It plans as many high-priority tasks as possible, uses deadlines to break ties, shares the work fairly, and explains every task it leaves out.
- **Sprint plans**: the backend works out each member's hours for the sprint (weekly hours spread over Monday to Friday), sends the backlog to the optimizer, and saves the plan in one transaction. Tasks planned in an earlier sprint count as done, and tasks planned in another sprint are left alone. If the optimizer is down, the earlier plan is kept and the API answers `503`.
- **Sprint plan screen** (React, TypeScript): log in or create an account, choose a team, create a sprint, plan it with one click, and see each member's tasks and load, and why each remaining task was left out.
- **Team screen** (React): create a team, add skills, and add, edit and remove members with their weekly hours and skills. Removing a member asks first; their planned tasks go back to the backlog.
- **Member leave**: record the days a member is away. The sprint plan takes each working day of leave off their hours (weekends are not counted, and overlapping leave of the same member is refused), and shows how many days they are away.
- **Backlog screen** (React): add, edit and delete tasks: title, description, priority, story points, deadline, required skill and the tasks each one must wait for. Tasks without story points are flagged, because the planner leaves them out. A change that would create a dependency loop is refused with a clear message.
- **Story point suggestions** (scikit-learn): a **Suggest points** button fills in story points from the task's title and description, scaled to the team's own earlier estimates. The model is measured against simple baselines on newer issues it never saw (see [Story point model](#story-point-model)).
- **Input validation** with clear error messages, parameterised SQL, and transactions so that a request is saved completely or not at all.
- **Automated tests**: Vitest + Supertest for the backend, Vitest + Testing Library for the frontend, pytest for the optimizer, all running in GitHub Actions on every pull request.
- **Docker Compose**: one command starts the database, backend, optimizer and frontend (nginx). Every pull request also builds the images, starts them and runs an end-to-end smoke test.
- **Continuous delivery**: after CI passes on `main`, GitHub Actions publishes the three images to GitHub Container Registry, tagged `latest` and with the commit.
- **Request logging**: every request gets an id that follows it from nginx through the backend to the optimizer; each service writes one JSON line per request (never bodies, passwords or cookies).

### Planned
- **A stronger story point model** (DistilBERT), kept only if it beats the current one on the same test.

## Tech stack

| Area | Technology |
|---|---|
| Backend | Node.js 22, Express 5, TypeScript |
| Database | PostgreSQL 18 |
| Validation | Zod |
| Authentication | scrypt (Node.js crypto), JWT (jose), httpOnly cookies |
| Testing (backend) | Vitest, Supertest |
| Optimizer | Python 3.14, FastAPI, Google OR-Tools (CP-SAT), Pydantic |
| Machine learning | scikit-learn (TF-IDF, ridge regression) |
| Testing (optimizer) | pytest |
| Frontend | React 19, TypeScript, Vite |
| Testing (frontend) | Vitest, Testing Library |
| Containers | Docker, Docker Compose, nginx |
| CI/CD | GitHub Actions, GitHub Container Registry |
| Planned | Hugging Face (DistilBERT) |

## Project structure

```
.
├── .github/
│   ├── workflows/ci.yml          # CI: tests, plus a Docker build and smoke test, on every pull request
│   ├── workflows/cd.yml          # CD: publishes the Docker images after CI passes on main
│   └── pull_request_template.md
├── backend/
│   ├── src/
│   │   ├── app.ts                # Express app: routes and error handling
│   │   ├── index.ts              # Starts the server
│   │   ├── auth.ts               # Password hashing, session tokens (JWT) and the cookie
│   │   ├── guards.ts             # Middleware: must be logged in, must own the team
│   │   ├── db.ts                 # PostgreSQL connection pool
│   │   ├── graph.ts              # Dependency loop detection (depth-first search)
│   │   ├── capacity.ts           # Working days, leave days and each member's hours in a sprint
│   │   ├── optimizer.ts          # Calls the optimizer and the story point model, and checks their answers
│   │   ├── validation.ts         # Shared input validation helpers
│   │   ├── logger.ts             # Structured JSON logs and request ids
│   │   └── routes/               # auth, teams, skills, members, tasks, sprints, plans
│   ├── tests/                    # API and unit tests
│   └── Dockerfile
├── database/
│   ├── schema.sql                # Tables and constraints (for a new database)
│   ├── docker-init.sh            # Creates the app's database user in Docker
│   └── migrations/               # Changes for a database created before them
├── frontend/
│   ├── vite.config.ts            # Dev server (forwards /api to the backend) and test settings
│   ├── nginx.conf                # In Docker: serves the app and forwards /api to the backend
│   ├── Dockerfile
│   └── src/
│       ├── App.tsx               # Shows the login page or the workspace
│       ├── api.ts                # Types and every call to the backend
│       ├── useLoad.ts            # Hook for loading data
│       ├── components/           # Login page, team picker, backlog, team and member forms, sprints, sprint plan
│       └── test/                 # Test setup and the fake backend
└── optimizer/
    ├── main.py                   # FastAPI app: POST /optimize, POST /estimate, GET /health
    ├── models.py                 # Request and response shapes (Pydantic)
    ├── solver.py                 # The CP-SAT model and the reasons for unplanned tasks
    ├── estimator.py              # The story point model: train, suggest, save and load
    ├── train_estimator.py        # Downloads the dataset, measures the model, saves it
    ├── data/                     # The downloaded dataset (not committed)
    ├── artifacts/                # The trained model (not committed)
    ├── request_log.py            # Structured JSON logs and request ids
    ├── Dockerfile
    └── tests/                    # pytest tests
├── scripts/smoke-test.sh         # End-to-end check of the running Docker setup
├── docker-compose.yml            # All four services together
└── .env.example                  # Settings for Docker Compose (copy to .env)
```

## Run with Docker

The quickest way to try Agilix. Needs only [Docker Desktop](https://www.docker.com/products/docker-desktop/) (or Docker Engine with Compose).

1. Copy `.env.example` to `.env` (in the project root) and give each setting a long random value. The file explains how; `.env` is ignored by Git.
2. Start everything:

```bash
docker compose up --build
```

3. Open `http://localhost:8080` and create an account.

The database is kept in a Docker volume, so your data survives `docker compose down`. To delete it too, use `docker compose down -v`. Only the frontend is reachable from your computer (port 8080); the database, backend and optimizer are only reachable by each other.

Story point suggestions need the trained model in `optimizer/artifacts/` (see step 4 below). The optimizer container reads it from there; without it, everything else works.

To check a running setup end to end (from Git Bash on Windows):

```bash
bash scripts/smoke-test.sh
```

## Run without Docker (for development)

### Prerequisites
- Node.js 22
- PostgreSQL 18
- Python 3.14 (for the optimizer)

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

**Database created before login was added?** Run the migrations instead of starting again. They keep your data:

1. As `postgres`: `\i 'path/to/Agilix/database/migrations/001_add_users.sql'`
2. Start the app and register your account (step 5).
3. As `postgres`: `\i 'path/to/Agilix/database/migrations/002_claim_existing_data.sql'`. Your existing teams and skills now belong to that account.

### 2. Configure the backend

```bash
cd backend
cp .env.example .env      # on Windows PowerShell: Copy-Item .env.example .env
```

Edit `.env` and set `DB_PASSWORD` to the password you chose. Set `JWT_SECRET` to a long random value, which signs the login tokens:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Anyone who knows `JWT_SECRET` can log in as any user, so keep it as private as a password. `OPTIMIZER_URL` is where the optimizer runs (step 4). `.env` is ignored by Git and must never be committed.

### 3. Install and run

```bash
npm ci
npm run dev
```

The API runs on `http://localhost:3000`. Check it with `GET /api/health`.

### 4. Run the optimizer

From the `optimizer` folder:

```bash
python -m venv .venv               # Windows with several Pythons: py -3.14 -m venv .venv
.venv\Scripts\activate             # macOS / Linux: source .venv/bin/activate
pip install -r requirements-dev.txt
uvicorn main:app --reload --port 8000
```

Interactive API docs open at `http://localhost:8000/docs`. Keep it running while you plan sprints through the backend.

To turn on story point suggestions, train the model once (in a second terminal, from the `optimizer` folder with the virtual environment active). It downloads the dataset (about 17 MB), prints how well the model does, and saves it to `artifacts/`. It takes a few minutes:

```bash
python train_estimator.py
```

Without it, everything else works and the **Suggest points** button explains that the model is not trained yet.

### 5. Run the frontend

From the `frontend` folder, with the backend and the optimizer running:

```bash
npm ci
npm run dev
```

Open `http://localhost:5173`, create an account, then create a team, add its members on the **Team** tab and its tasks on the **Backlog** tab.

## API

All request and response bodies are JSON.

Everything except `/api/health` and `/api/auth/*` needs a logged-in user (the `session` cookie) and answers `401` without one. You only ever see your own teams and skills.

| Method | Endpoint | Description |
|---|---|---|
| GET | `/api/health` | Server and database status |
| POST | `/api/auth/register` | Create an account (`email`, `password` of at least 8 characters) and log in |
| POST | `/api/auth/login` | Log in (`email`, `password`); sets the session cookie |
| POST | `/api/auth/logout` | Log out; clears the session cookie |
| GET | `/api/auth/me` | The logged-in user |
| POST | `/api/teams` | Create a team (`name`, `hoursPerPoint`) |
| GET | `/api/teams` | List teams |
| GET | `/api/teams/:id` | Get one team |
| POST | `/api/skills` | Create a skill (`name`) |
| GET | `/api/skills` | List skills |
| POST | `/api/teams/:teamId/members` | Add a member (`name`, `weeklyHours`, `skillIds`) |
| GET | `/api/teams/:teamId/members` | List a team's members with their skills and leave |
| PATCH | `/api/teams/:teamId/members/:memberId` | Change a member: any of `name`, `weeklyHours`, `skillIds` (replaces their skills) |
| DELETE | `/api/teams/:teamId/members/:memberId` | Remove a member (their planned tasks go back to the backlog) |
| POST | `/api/teams/:teamId/members/:memberId/leaves` | Add leave (`startDate`, `endDate`, at most 366 days); refused with 409 if it overlaps the member's other leave |
| DELETE | `/api/teams/:teamId/members/:memberId/leaves/:leaveId` | Remove leave |
| POST | `/api/teams/:teamId/tasks` | Create a task (`title`, `priority`, optional `description`, `deadline`, `storyPoints`, `requiredSkillId`, `dependsOn`) |
| GET | `/api/teams/:teamId/tasks` | List tasks by priority |
| POST | `/api/teams/:teamId/tasks/:taskId/dependencies` | Add a dependency (`dependsOnTaskId`); refused with 409 if it would create a loop |
| DELETE | `/api/teams/:teamId/tasks/:taskId/dependencies/:dependsOnTaskId` | Remove a dependency |
| PATCH | `/api/teams/:teamId/tasks/:taskId` | Change a task: any of its fields; `null` clears an optional one, and `dependsOn` replaces its dependencies (a loop is refused with `409`) |
| DELETE | `/api/teams/:teamId/tasks/:taskId` | Delete a task (also removes it from sprint plans and from other tasks' dependencies) |
| POST | `/api/teams/:teamId/tasks/estimate` | Suggest story points (`title`, optional `description`), scaled to the team's estimated tasks; `503` if the model is not trained |
| POST | `/api/teams/:teamId/sprints` | Create a sprint (`name`, `startDate`, `endDate`); refused with 409 if it overlaps another sprint of the team |
| GET | `/api/teams/:teamId/sprints` | List a team's sprints by start date |
| POST | `/api/teams/:teamId/sprints/:sprintId/plan` | Plan the sprint with the optimizer and save it (replaces an earlier plan of this sprint); returns the assignments, each member's load (hours after leave, and days on leave) and the reason for every task left out |
| GET | `/api/teams/:teamId/sprints/:sprintId/plan` | The saved plan of a sprint and each member's load |

Example:

```bash
# Log in and keep the session cookie in cookies.txt
curl -c cookies.txt -X POST http://localhost:3000/api/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email": "you@example.com", "password": "your-password"}'

# Send the cookie with each request
curl -b cookies.txt -X POST http://localhost:3000/api/teams \
  -H "Content-Type: application/json" \
  -d '{"name": "Alpha", "hoursPerPoint": 2}'
```

Errors use these status codes: `400` invalid input, `401` not logged in (or wrong email or password), `404` not found (including another user's team), `409` conflict (duplicate name, dependency loop, overlapping sprint or leave, or a backlog that changed while planning), `500` unexpected error, `502` the optimizer failed, `503` the optimizer is not reachable.

### Optimizer API

`POST /optimize` takes the sprint, the members with the hours they have in this sprint, and the tasks. It returns who does what, and a reason for every task left out.

```json
{
  "hoursPerPoint": 2,
  "sprint": { "startDate": "2026-12-01", "endDate": "2026-12-14" },
  "members": [{ "id": 1, "availableHours": 40, "skillIds": [1] }],
  "tasks": [
    { "id": 1, "priority": 1, "storyPoints": 5, "requiredSkillId": 1 },
    { "id": 2, "priority": 2 }
  ]
}
```

```json
{
  "status": "optimal",
  "assignments": [{ "taskId": 1, "memberId": 1, "hours": 10.0 }],
  "unplanned": [
    { "taskId": 2, "reason": "no_story_points", "message": "Has no story points yet, so its size is unknown. Estimate it first." }
  ],
  "memberLoad": [{ "memberId": 1, "plannedHours": 10.0, "availableHours": 40.0 }]
}
```

Reasons a task can be left out: `no_story_points`, `no_member_with_skill`, `too_big` (bigger than anyone's free hours), `dependency_not_planned`, `not_enough_capacity`.

How it decides: each task is a yes/no choice per member. The solver keeps every member within their hours, matches required skills, only plans a task when the tasks it depends on are planned too, and then picks the set of tasks that includes as many priority-1 tasks as possible, then priority 2, and so on, with deadlines inside the sprint breaking ties. Keeping that choice, it then shares the work so the busiest member is as lightly loaded as possible (relative to their own hours).

`POST /estimate` takes a task's `title`, optional `description`, and the `teamStoryPoints` of the team's estimated tasks. It returns `{ "storyPoints": 5, "basis": "team" }`, or `"basis": "default"` when the team has fewer than 3 estimated tasks.

## Story point model

**Data.** The public dataset from Choetkiertikul et al., [*A deep learning model for estimating story points*](https://doi.org/10.1109/TSE.2018.2792473) (IEEE TSE, 2018): 23,313 issues with story points from 16 open-source projects, each with a title and description. `train_estimator.py` downloads it from the [authors' repository](https://github.com/morakotch/datasets). The dataset has no license file, so neither the data nor the trained model is committed.

**The problem with story points.** Points are relative to each team: one team's 3 is another team's 8. So the model does not predict points directly. It predicts how much bigger or smaller a task is than the team's typical task, and the answer is scaled by that team's median story points. A team with fewer than 3 estimated tasks gets the median of the training data instead.

**Model.** TF-IDF of the title and description (words and word pairs), then ridge regression on log(points / team median). Suggestions are rounded to the planning poker scale 1, 2, 3, 5, 8, 13, 20, 40, 100. XGBoost on the same features (reduced to 200 dimensions) was tried and was no better on the validation set, so the simpler model was kept.

**How it is measured.** Each project is split by time: the oldest 60% to train, the next 20% to choose the regularisation strength, and the newest 20% to test, once. A random split would put near-identical issues from the same weeks on both sides and make the score look better than it is.

**Results** on the test part (4,671 issues), as mean absolute error in story points (lower is better):

| Method | All issues | Mean of the 16 projects |
|---|---|---|
| Guess the median of all projects | 3.26 | 2.96 |
| Guess the team's own median | 2.98 | 2.55 |
| **Model, rounded to the scale** | **2.82** | **2.41** |

The model is about 5% better than the team's own median and does better on 13 of the 16 projects. That is a modest gain: story points are hard to predict from text alone, and research on this dataset has found the same. The suggestion is a starting point, and the team can change it.

## Testing

The tests use a separate database, so they never touch your real data. They refuse to run unless the database name ends in `_test`.

1. Create `sprintplanner_test` the same way as in step 1 (same schema, same `GRANT`).
2. Copy `.env` to `.env.test` and change `DB_NAME` to `sprintplanner_test`. It needs a `JWT_SECRET` too (any 32 characters or more).
3. Run:

```bash
npm test
```

The backend tests do not need Python: they start a small fake optimizer inside the test run.

Optimizer tests (from the `optimizer` folder, with the virtual environment active). They train a tiny model on a few made-up tasks, so they need neither the dataset nor the trained model:

```bash
python -m pytest
```

Frontend tests (from the `frontend` folder). They use a fake backend, so nothing else needs to be running:

```bash
npm test
```

In CI, GitHub Actions runs all three on every pull request: it starts a temporary PostgreSQL for the backend tests, installs Python for the optimizer tests, and also lints and builds the frontend. A fourth job builds the Docker images, starts them with Docker Compose and runs `scripts/smoke-test.sh`.

## Logging

Each service writes one JSON object per line, so logs can be searched by field:

```json
{"time":"2026-12-15T10:08:56.598Z","level":"info","service":"backend","msg":"request","requestId":"b9ad783b…","method":"POST","path":"/api/teams/3/tasks/estimate","status":200,"durationMs":336.4,"userId":3}
```

nginx gives every request an id and sends it on in the `X-Request-Id` header; the backend passes it to the optimizer and sends it back to the browser. So one user action can be followed through all three services:

```bash
docker compose logs | grep b9ad783b
```

Request bodies, cookies, headers and query strings are never logged, because they can contain passwords and session tokens. Successful health checks are not logged.

## Continuous delivery

After a pull request is merged and CI passes on `main`, `.github/workflows/cd.yml` builds the three images and publishes them to GitHub Container Registry:

- `ghcr.io/kusumithabannur/agilix-backend`
- `ghcr.io/kusumithabannur/agilix-optimizer`
- `ghcr.io/kusumithabannur/agilix-frontend`

Each is tagged `latest` and `sha-<commit>`, so any published version can be traced back to its code. With the images published, `docker compose pull` followed by `docker compose up` runs them without building. The packages are public, so anyone can pull them without logging in, for example `docker pull ghcr.io/kusumithabannur/agilix-backend:latest`.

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
- [x] Sprint optimizer (Python, FastAPI, OR-Tools)
- [x] Save and explain sprint plans
- [x] Sprint plan screen (React)
- [x] Accounts and login
- [x] Team screen (React)
- [x] Backlog screen (React)
- [x] Story point suggestions (TF-IDF + ridge regression, measured against baselines)
- [x] Docker Compose, continuous delivery to GitHub Container Registry, structured request logging
- [x] Member leave (reduces capacity)
- [ ] DistilBERT story point model (compared with the current one on the same test)