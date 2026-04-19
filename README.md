# 🧠 Multi-Agent Task Planner

A full-stack intelligent planner where **two AI agents collaborate** to turn vague goals into structured, reviewed task plans with dependency tracking.

> Type a goal → Planner Agent decomposes it → Reviewer Agent critiques & improves → You manage tasks via Kanban

---

## Architecture

```mermaid
graph LR
  subgraph Frontend["React + TypeScript (Vite)"]
    UI[Goal Input & Kanban UI]
  end

  subgraph AI["Python AI Service (FastAPI)"]
    PA[🤖 Planner Agent]
    RA[🔍 Reviewer Agent]
    PA -->|structured plan| RA
  end

  subgraph API["Node.js Task API (Express)"]
    CRUD[REST CRUD]
    DB[(SQLite via Prisma)]
    CRUD --> DB
  end

  UI -->|SSE stream| AI
  UI -->|REST| API
  RA -->|revised plan| UI
```

### Service Breakdown

| Service | Tech | Responsibility |
|---------|------|---------------|
| **AI Service** | Python · FastAPI · LangChain | Runs Planner + Reviewer agents, returns structured JSON plans via SSE streaming |
| **Task API** | Node.js · Express · Prisma · SQLite | CRUD operations on plans and tasks, persistent storage |
| **Frontend** | React · TypeScript · Vite · Framer Motion | Goal input, real-time pipeline stepper, Kanban board, dependency tree |

---

## Features

- ✅ **Two-agent pipeline** — Planner decomposes goals, Reviewer critiques and improves
- ✅ **Structured JSON output** — Enforced via Pydantic schemas + LLM structured output
- ✅ **Real-time SSE streaming** — Pipeline stepper shows actual agent stage transitions
- ✅ **Kanban board** — Click cards to cycle status (todo → in-progress → done)
- ✅ **Dependency tree** — Visualize task blockers and execution order
- ✅ **Plan history** — Sidebar with all saved plans, switch between them
- ✅ **Agent reasoning visible** — Planner & Reviewer chain-of-thought displayed in UI
- ✅ **Reviewer critique** — Separate critique section below each plan
- ✅ **Dark glassmorphism UI** — Premium design with animations and blur effects
- ✅ **Fallback mode** — Works without API keys using intelligent mock plans

---

## Repo Structure

```
multi-agent-planner/
├── ai-service/          # FastAPI + LangChain agent orchestration
│   ├── main.py          # Planner & Reviewer agents, SSE streaming
│   ├── requirements.txt
│   └── .env.example
├── task-api/            # Express + Prisma + SQLite CRUD backend
│   ├── index.ts         # REST API with Zod validation
│   ├── prisma/
│   │   └── schema.prisma
│   └── .env.example
├── frontend/            # React + TypeScript UI (Vite)
│   ├── src/
│   │   ├── App.tsx      # Main UI with Kanban, pipeline stepper
│   │   ├── api.ts       # Typed API layer with SSE support
│   │   ├── types.ts     # Shared TypeScript interfaces
│   │   └── index.css    # Dark glassmorphism design system
│   └── .env.example
└── README.md
```

---

## Local Setup

### Prerequisites

- Python 3.10+
- Node.js 18+
- npm

### 1. AI Service

```bash
cd ai-service
python3 -m venv venv
source venv/bin/activate
pip install -r requirements.txt
cp .env.example .env          # Add your API key(s)
uvicorn main:app --reload --host 0.0.0.0 --port 8000
```

**`ai-service/.env.example`**

```env
GROQ_API_KEY="your_groq_api_key_here"
OPENAI_API_KEY="your_openai_api_key_here"
GEMINI_API_KEY="your_gemini_api_key_here"
```

> The system prioritizes the rapid `llama-3.1-8b-instant` model via Groq API. If no valid API keys are set, the service safely falls back to offline intelligent mock plans.

### 2. Task API

```bash
cd task-api
npm install
cp .env.example .env
npm run prisma:generate
npm run db:push
npm run dev
```

**`task-api/.env.example`**

```env
DATABASE_URL="file:./dev.db"
PORT=3000
```

### 3. Frontend

```bash
cd frontend
npm install
cp .env.example .env
npm run dev
```

**`frontend/.env.example`**

```env
VITE_PYTHON_API_URL=http://localhost:8000
VITE_NODE_API_URL=http://localhost:3000
```

---

## API Endpoints

### AI Service (`localhost:8000`)

| Method | Endpoint | Description |
|--------|----------|-------------|
| `POST` | `/generate-plan` | Standard plan generation (Planner → Reviewer) |
| `POST` | `/generate-plan-stream` | SSE streaming with real-time agent stage events |
| `GET` | `/health` | Health check |

### Task API (`localhost:3000`)

| Method | Endpoint | Description |
|--------|----------|-------------|
| `POST` | `/plans` | Create plan from agent output |
| `GET` | `/plans` | List all plans |
| `GET` | `/plans/:id` | Fetch single plan with tasks |
| `PATCH` | `/tasks/:id` | Update task status (`todo` / `in-progress` / `done`) |
| `DELETE` | `/plans/:id` | Delete a plan |
| `GET` | `/health` | Health check |

---

## Multi-Agent Design

### Planner Agent
- Receives user goal + deadline + priority
- Generates 5–10 structured sub-tasks via LLM with structured output
- Each task has: `id`, `title`, `description`, `estimated_hours`, `priority`, `dependencies`
- Enforces schema via Pydantic `PlannerOutput` model + `with_structured_output()`

### Reviewer Agent
- Receives the Planner's output as context
- Critiques: missing tasks, unrealistic estimates, unclear dependencies
- Returns revised task list + plain-language critique + reasoning summary
- Separate class from Planner — not one big prompt

### SSE Streaming Pipeline
The `/generate-plan-stream` endpoint sends server-sent events:
1. `planner_start` — Planner agent begins
2. `planner_done` — Planner finished, includes reasoning
3. `reviewer_start` — Reviewer agent begins
4. `reviewer_done` — Full reviewed plan returned

---

## Deploy (Railway + Vercel)

### Python AI Service — Railway

- Push `ai-service` to GitHub
- Railway → New Project → Deploy from GitHub
- Start command: `uvicorn main:app --host 0.0.0.0 --port $PORT`
- Add `OPENAI_API_KEY` or `GEMINI_API_KEY` in Railway env vars

### Node.js API — Railway (Second Service)

- Add second service in same Railway project
- Build command: `npm run build`
- Start command: `npm run start`
- Set `DATABASE_URL=file:./dev.db`

### Frontend — Vercel

- Push `frontend` to GitHub, connect to Vercel
- Set `VITE_PYTHON_API_URL` and `VITE_NODE_API_URL` env vars
- Vercel auto-deploys on push to main

---

## Demo Links

- **Frontend**: `ADD_VERCEL_URL_HERE`
- **Task API**: `ADD_RAILWAY_TASK_API_URL_HERE`
- **AI Service**: `ADD_RAILWAY_AI_SERVICE_URL_HERE`

---

## Build Verification

```bash
# AI Service
cd ai-service && python3 -c "import ast, pathlib; ast.parse(pathlib.Path('main.py').read_text()); print('OK')"

# Task API
cd task-api && npm run build

# Frontend
cd frontend && npm run build
```

---

## Submission Checklist

- [x] Monorepo with `ai-service`, `task-api`, `frontend`
- [x] Two separate agents (Planner + Reviewer) — not one prompt
- [x] Structured JSON via Pydantic schemas + LLM structured output
- [x] SSE streaming for real-time agent pipeline visibility
- [x] REST API with Zod validation, SQLite persistence, proper error handling
- [x] Kanban board with persistent status updates
- [x] Dependency tree visualization
- [x] Agent critique and reasoning visible in UI
- [x] Plan history with multi-plan support
- [x] Premium dark glassmorphism UI with Framer Motion animations
- [x] `.env.example` for all three services
- [x] Architecture diagram + setup docs in README
