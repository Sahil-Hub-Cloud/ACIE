# ACIE — Structural Blast Radius Engine for TypeScript Monorepos

> **Know what your PR touches before you merge.** ACIE builds deterministic AST dependency graphs for TypeScript & JavaScript monorepos, scores structural blast radius (0–100), calibrates thresholds against your real merge outcomes, and enforces CI merge gates.

## Quick Start (60 seconds)

```bash
# 1. Clone and install
git clone https://github.com/Sahil-Hub-Cloud/ACIE.git
cd ACIE
pnpm install

# 2. Configure environment (see .env.example)
cp .env.example .env.local
# Fill in: GITHUB_APP_ID, GITHUB_APP_PRIVATE_KEY, GITHUB_CLIENT_ID, GITHUB_CLIENT_SECRET,
#          GITHUB_WEBHOOK_SECRET, JWT_SECRET, TURSO_DATABASE_URL, TURSO_AUTH_TOKEN

# 3. Start development
pnpm dev
# → Web dashboard at http://localhost:3000
# → CLI available via `pnpm cli`

# 4. Install the GitHub App on a test repo
# Settings → Developer settings → GitHub Apps → [Your App] → Install App
# Select repositories → Save

# 5. Open a PR → watch the blast-radius comment appear
```

## Architecture

```mermaid
graph TB
  subgraph "GitHub"
    PR[Pull Request] --> Webhook[Webhook Event]
  end
  
  Webhook -->|HMAC Verify| Analyze["/api/webhooks/analyze"]
  
  Analyze --> Diff[Diff Analysis]
  Diff -->|Extract Changed Exports| Importers[Find Importers]
  Importers -->|Stored Graph or Code Search| Graph[Dependency Graph]
  Graph --> BFS[BFS Blast Radius]
  BFS --> Scorer[Risk Scorer 0-100]
  
  Scorer -->|Generate| Comment[PR Comment]
  Scorer -->|Generate| CheckRun[GitHub Check Run]
  Scorer -->|Select| Tests[Test Selection]
  Scorer -->|Suggest| Reviewers[Reviewer Suggestions]
  
  CheckRun --> GitHub[(GitHub)]
  Comment --> GitHub
  
  Analyze --> DB[(Turso/libSQL)]
  DB --> Dashboard[Next.js Dashboard]
  
  CLI["CLI: acie index / analyze / calibrate / serve"] --> LocalDB[(SQLite)]
  LocalDB -.->|Same Engine| Graph
```

### Monorepo Structure

```
acie/
├── apps/
│   ├── cli/          # Core CLI — index repos, analyze blast radius locally
│   └── web/          # Next.js 14 dashboard + ALL API route handlers
├── packages/
│   ├── engine/       # Single source of truth: scoring, BFS, entry-points, services
│   ├── shared/       # Shared TypeScript types (@acie/shared)
│   └── config/       # ESLint + TypeScript configs
├── infra/docker/     # Dockerfile + docker-compose (web only)
└── .github/workflows/ci.yml
```

## What It Does

| Feature | Description |
|---------|-------------|
| **Blast Radius** | BFS on dependency graph from changed files → all downstream dependents |
| **Proof Paths** | Each impacted file shows exact chain: `a.ts → b.ts → c.ts (via symbol)` |
| **Risk Score** | 0-100 heuristic (entry points + services + depth + files + symbols) |
| **Test Selection** | Heuristic "likely affected tests" with confidence (high/medium/low) |
| **Reviewer Suggestions** | From CODEOWNERS (falls back to git-blame) |
| **GitHub Check Run** | Advisory on Free tier; blocking Gate Mode (`failure`) on Pro/Enterprise when threshold or path rules breach |
| **Gate Mode** | Per-repo risk threshold + path overrides (e.g. `src/auth/** >= 60`) and CLI `--fail-on <threshold>` |
| **Outcome Calibration** | Log PR outcomes (`/calibration`) or benchmark git history (`acie calibrate`) for live precision & recall |
| **Performance Budget** | 60s webhook budget with per-PR duration tracking |
| **Tenant Isolation** | Every read/write scoped to installations the user claimed |

## Risk Levels

| Level | Score | Meaning |
|-------|-------|---------|
| LOW | 0-25 | Little structural reach |
| MEDIUM | 26-50 | Limited downstream fan-out |
| HIGH | 51-75 | Broad downstream fan-out |
| CRITICAL | 76-100 | Entry points in blast radius |

> **Calibrate before gating:** Risk scores start as a structural heuristic. Use `/calibration` or `acie calibrate` on your repo history to measure precision/recall before enabling blocking Gate Mode.

## Tech Stack

| Layer | Technology |
|-------|------------|
| **Monorepo** | pnpm 10 workspaces + Turborepo 2 |
| **Web** | Next.js 14 (App Router), React 18, Tailwind CSS |
| **Dashboard** | React Flow (graph viz), Zustand (state) |
| **Database** | Turso/libSQL (web), better-sqlite3 (CLI) |
| **Auth** | GitHub OAuth → HS256 JWT in httpOnly cookie, Edge middleware |
| **GitHub** | GitHub App (RS256 JWT, installation tokens) + PAT fallback |
| **CLI Parsing** | tree-sitter + tree-sitter-typescript (AST) with regex fallback |
| **Testing** | vitest (149 tests) |
| **CI** | GitHub Actions (build → lint → typecheck → test) |

## Honest Limitations

| Area | Status |
|------|--------|
| **Language support** | TypeScript/JavaScript only (Python/Go parse but no symbol extraction) |
| **Symbol-level edges** | Import/export only — no `calls`, `extends`, `implements` yet |
| **Incremental indexing** | Not implemented — full re-index on each `acie index` |
| **Cross-repo impact** | Not supported — single-repo analysis only |
| **Server-side indexing** | CLI-only — web dashboard shows empty graph with `source: 'cli'` |
| **Score calibration** | Uncalibrated heuristic — do not gate merges on score alone |
| **Test selection** | Heuristic only — no dynamic analysis or coverage data |
| **Reviewer fallback** | CODEOWNERS only — git-blame fallback not yet implemented |

## CLI Usage

```bash
# Build the binary
pnpm cli build

# Initialize in a repo
acie init

# Index the dependency graph (run after each significant change)
acie index [path]

# Analyze a PR or local changes (with optional CI gate threshold)
acie analyze -b main -h HEAD --pr-url https://github.com/owner/repo/pull/1 --fail-on 75

# Calibrate thresholds against real git commit history
acie calibrate --limit 50 --threshold 70

# Start local API server to query graph
acie serve -p 3002
```

## Dashboard Pages

| Route | Description |
|-------|-------------|
| `/pricing` | Free ($0), Pro ($49/mo/repo Gate Mode), Enterprise ($499/mo/org) plans |
| `/repos` | List repos from GitHub App installations (auto-registered) |
| `/repos/:id` | Repo detail with Merge Gate configuration, path rules & dependency graph |
| `/analysis` | Audit log of all PR analyses (tenant-scoped) |
| `/analysis/:id` | Full blast-radius detail with proof paths + test selection + reviewers |
| `/calibration` | Precision, recall, confusion matrix & PR outcome logger |
| `/graph` | Global dependency graph explorer |
| `/settings` | Auth/session/OAuth/webhook/DB status |

## Environment Variables

See `.env.example` for all variables. **Required:**

```bash
# GitHub App
GITHUB_APP_ID=
GITHUB_APP_PRIVATE_KEY=
GITHUB_CLIENT_ID=
GITHUB_CLIENT_SECRET=
GITHUB_WEBHOOK_SECRET=

# Auth
JWT_SECRET=

# Database (Turso)
TURSO_DATABASE_URL=
TURSO_AUTH_TOKEN=
```

## Testing

```bash
# All tests
pnpm test

# Specific package
pnpm --filter @acie/engine test
pnpm --filter @acie/cli test
pnpm --filter @acie/web test
```

## CI/CD

```yaml
# .github/workflows/ci.yml runs on push/PR to main
jobs:
  verify:
    steps:
      - checkout
      - setup-node (v22) + pnpm 10
      - install (frozen-lockfile)
      - build
      - lint
      - typecheck
      - test
```

## License

MIT — Built by [Sahil-Hub-Cloud](https://github.com/Sahil-Hub-Cloud)