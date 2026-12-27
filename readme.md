# FlowForge — Distributed AI Task & Worker Orchestration System

FlowForge is a full-stack distributed worker system built with **Node.js (Express 5)**, **PostgreSQL**, **Redis + BullMQ**, **Google Gemini AI**, **Cloudinary**, and **React (Vite)**. Users submit PDF processing tasks through the web UI; an orchestrator classifies and decomposes multi-section summarization tasks into parallel subtasks, dispatches jobs across isolated worker processes, tracks execution attempts, and aggregates section summaries back into the parent task.

---

## Architecture Overview

```text
┌───────────────────────────┐
│   React Frontend (Vite)   │  HTTP + HTTP-only JWT cookies (/api/v1/*)
└─────────────┬─────────────┘
              │
              ▼
┌───────────────────────────┐       ┌──────────────────────────────┐
│    API Server (Express)   │──────▶│   PostgreSQL (State & Locks) │
│      server/index.js      │       │  users, tasks, workers,      │
└─────────────┬─────────────┘       │  task_executions             │
              │ BullMQ: task-queue  └──────────────▲───────────────┘
              ▼                                    │
┌───────────────────────────┐                      │
│     Task Orchestrator     │──────────────────────┤
│  orchestratorProcess.js   │  SKIP LOCKED         │
│  - Gemini classification  │  worker reservation  │
│  - PDF section discovery  │                      │
│  - Subtask creation       │                      │
└─────────────┬─────────────┘                      │
              │ BullMQ: worker-<id>-queue          │
              ▼                                    │
┌───────────────────────────┐                      │
│  Worker Manager & Pool    │──────────────────────┘
│     workerManager.js      │  heartbeats, execution records,
│  ├── worker-1 (Process)   │  parent summary aggregation
│  └── worker-2 (Process)   │
└───────────────────────────┘
```

### Key Features
- **Decoupled Multi-Process Runtime:** Separate HTTP API server, BullMQ Task Orchestrator, and supervised Worker Pool (`child_process.fork` with auto-restart and graceful `SIGINT`/`SIGTERM` shutdown).
- **AI Task Classification & Rule Fallback:** Uses `@google/genai` to classify task type, priority, complexity, required capabilities, and decomposability, with deterministic keyword fallback if AI is unavailable.
- **Map-Reduce PDF Section Summarization:** Discovers document sections using `pdf-parse` + Gemini, creates idempotent child subtasks, dispatches them across idle workers using `FOR UPDATE SKIP LOCKED`, and atomically aggregates completed child summaries into the parent task (falling back to single-worker execution when fewer than 2 sections are found).
- **Fault Tolerance & Retry Handling:** Exponential backoff retries (`5` attempts on `task-queue`, `3` attempts on worker queues), stale execution recovery (`recoverStaleExecutions`), delayed re-check when all workers are busy, and failure propagation from failed child subtasks.
- **Security:** HTTP-only JWT access/refresh cookies with SHA-256 hashed refresh token rotation, protected worker and task endpoints, Helmet, CORS allowlisting, and global JSON error handling.

---

## Project Structure

```text
Flow-Forge/
├── client/                         # React 18 + Vite frontend
│   └── src/
│       ├── api/api.js              # Fetch client with automatic 401 token refresh
│       ├── auth/AuthContext.jsx    # Auth state provider
│       ├── components/             # Layout, HealthPill, shared UI components
│       └── pages/                  # Dashboard, Tasks, TaskDetail, Workers, WorkerDetail, Account, Login, Register, Profile
└── server/                         # Node.js ES Modules backend
    ├── app.js                      # Express app, CORS, routes, 404 & global error middleware
    ├── index.js                    # API server bootstrap (Postgres, Redis, BullMQ readiness)
    ├── src/
    │   ├── config/                 # Redis, workerRedis, Cloudinary helpers
    │   ├── controllers/            # Auth/user, task, worker, health controllers
    │   ├── db/                     # Pool config, schema.sql, seed.sql
    │   ├── middlewares/            # verifyJwt, multer upload guards, global errorMiddleware
    │   ├── orchestrator/           # taskOrchestrator, taskClassifier, sectionDiscovery, subtask services, workerSelector
    │   ├── queues/                 # task.queue.js, worker.queue.js
    │   ├── routes/                 # /health, /users, /tasks, /workers
    │   ├── services/               # ai.service, taskQueue.service, workerExecution.service, workerStatus.service
    │   ├── utils/                  # ApiError, ApiResponse, asyncHandler, token.utils
    │   └── worker/                 # workerManager, workerProcess, workerRuntime, taskProcessor
    └── tests/                      # Automated Node tests (node --test)
```

---

## Prerequisites

- **Node.js** v20+ (tested on v24)
- **PostgreSQL** 14+
- **Redis** 6+ (for BullMQ)
- **Cloudinary** account (for avatar & PDF storage)
- **Google Gemini API key** (for AI classification & summarization)

---

## Setup & Running Locally

### 1. Database Setup
Create a PostgreSQL database (e.g. `flowforge`) and apply the schema and worker seed:

```bash
psql -U postgres -d flowforge -f server/src/db/schema.sql
psql -U postgres -d flowforge -f server/src/db/seed.sql
```

### 2. Backend Setup
```bash
cd server
npm install
cp .env_sample .env   # Fill in PostgreSQL, Redis, JWT, Cloudinary, and Gemini credentials
```

Start the three backend processes in separate terminals:
```bash
# Terminal 1: Express API Server (port 5000)
npm run dev

# Terminal 2: Task Orchestrator
npm run orchestrator

# Terminal 3: Worker Manager (forks worker-1 & worker-2)
npm run workers
```

### 3. Frontend Setup
```bash
cd client
npm install
npm run dev          # Starts Vite dev server on http://localhost:5173
```

---

## Running Tests & Build Checks

```bash
# Backend unit & route tests
cd server
npm test

# Frontend production build
cd client
npm run build
```

---

## API Endpoints (`/api/v1`)

| Resource | Endpoints | Auth |
| :--- | :--- | :--- |
| **Health** | `GET /health` | Public |
| **Users** | `POST /users/register`, `POST /users/login`, `POST /users/refresh-token`, `GET /users/profile/:username` | Public / Optional |
| **Users (Auth)** | `POST /users/logout`, `GET /users/me`, `POST /users/setup-account` | JWT Cookie |
| **Tasks** | `POST /tasks`, `GET /tasks/get-all-task`, `GET /tasks/taskBy/:id`, `DELETE /tasks/:id` | JWT Cookie |
| **Workers** | `POST /workers/register`, `GET /workers/get-all`, `GET /workers/by/:id`, `PATCH /workers/status/:id` | JWT Cookie |
