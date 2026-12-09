# Salesforce CRUD Explorer & Agentforce Assistant — Technical Documentation

## 1. Executive Summary
**Salesforce CRUD Explorer** is a full-stack web application built with **React + Vite** and **Node.js + Express** (deployed serverlessly on **Netlify**). It integrates with **Salesforce** using **OAuth 2.0 (Authorization Code + PKCE)** via an **External Client App**, providing:
- Full **Create, Read, Update, and Delete (CRUD)** operations across **Account**, **Opportunity**, **Lead**, **Contact**, and **Case**.
- Dynamic Salesforce **`describe` metadata** inspection with customizable **5 to 10 displayed fields** per object.
- **20-record infinite scroll pagination** inside a fixed-viewport table with sticky column headers and a three-dot (`•••`) row action menu.
- A **Claude-style Home AI Assistant** connected to Salesforce **Agentforce** (`generateAiAgentResponse` / Agent API) with live OAuth 5-object SOQL fallback.

---

## 2. System Architecture

```mermaid
flowchart LR
    U["Client Browser (React + Vite)"] -->|"Static Assets"| CDN["Netlify CDN (client/dist)"]
    U -->|"HTTPS /auth/* & /api/*"| FN["Netlify Function (Express + serverless-http)"]
    FN <-->|"AES-256-GCM HttpOnly Cookie (sf_session)"| U
    FN -->|"OAuth 2.0 + PKCE"| SF_AUTH["Salesforce My Domain (/services/oauth2/*)"]
    FN -->|"REST CRUD, Describe, SOQL, Actions v64.0"| SF_DATA["Salesforce Data API (/services/data/*)"]
    FN -->|"Agent API v1 (Optional)"| SF_AGENT["Salesforce Agent API (/einstein/ai-agent/v1/*)"]
```

### Technology Stack
| Layer | Technology | Purpose |
|---|---|---|
| **Frontend** | React 18, Vite 5, `lucide-react` | Split-screen OAuth login, Claude-style AI assistant, object dropdown, 5–10 field picker, CRUD modals, infinite-scroll table |
| **Backend** | Node.js (ESM), Express 4, `serverless-http` | OAuth 2.0 + PKCE token broker, stateless encrypted cookie session, Salesforce REST & Agentforce proxy |
| **Session Security** | Node `crypto` (`aes-256-gcm`) | Stateless encrypted `HttpOnly` cookie (`sf_session`) compatible with serverless execution |
| **Hosting** | Netlify (Static CDN + Functions) | Single-origin HTTPS deployment (`https://nivas-project.netlify.app`) |

---

## 3. Repository Structure

```text
.
├── netlify.toml                         # Netlify build, publish, and /auth/* + /api/* rewrites
├── netlify/functions/server.js          # Serverless entrypoint re-exporting Express handler
├── package.json                         # Root scripts: install:all, build, start, dev
├── scripts/dev.js                       # Concurrent local runner for server (:4000) & client (:5173)
├── server/
│   ├── package.json
│   ├── .env.example                     # Environment variable template (server/.env is gitignored)
│   └── src/
│       ├── index.js                     # Express setup, CORS, cookieSession, serverless guard
│       ├── config.js                    # Env var loader, Netlify URL fallback, validation
│       ├── cookieSession.js             # AES-256-GCM encrypted cookie session middleware
│       ├── salesforceClient.js          # PKCE helpers, OAuth exchange/refresh, sfRequest, describe mapper
│       └── routes/
│           ├── auth.js                  # /auth/login, /auth/callback, /auth/status, /auth/logout
│           ├── salesforce.js            # /api/objects/* CRUD, describe, 20-record pagination
│           └── agent.js                 # /api/agent/* Agentforce & live 5-object SOQL assistant
└── client/
    ├── package.json
    ├── index.html
    ├── vite.config.js
    └── src/
        ├── main.jsx
        ├── api.js                       # authApi, sfApi, agentApi (credentials: 'include')
        ├── App.jsx                      # Auth gate, login UI, fixed workspace, table, infinite scroll
        ├── styles.css                   # Responsive fixed-viewport styling & Claude-style assistant UI
        └── components/
            ├── HomeView.jsx             # Claude-style light Salesforce AI Assistant
            ├── ObjectDropdown.jsx       # Icon dropdown: Home, Lead, Account, Contact, Opportunity, Case
            ├── FieldSelector.jsx        # 5–10 field customization popover
            ├── FieldInput.jsx           # Dynamic inputs (picklist, date, datetime, number, boolean, text)
            ├── RecordModal.jsx          # View, Create, Edit, and Delete modals
            └── RowActionMenu.jsx        # Three-dot (•••) row menu (View, Edit, Delete)
```

---

## 4. Salesforce-Side Configuration

### 4.1 My Domain
- Configured Salesforce **My Domain** as `SF_LOGIN_URL` (e.g., `https://<your-org-domain>.my.salesforce.com`).

### 4.2 External Client App (OAuth 2.0)
Configured in **Salesforce Setup → External Client App Manager**:
1. **Basic Information:**
   - **Distribution State:** `Local`
2. **API (Enable OAuth Settings):**
   - **Callback URLs:**
     - Local development: `http://localhost:4000/auth/callback`
     - Production (Netlify): `https://<your-site>.netlify.app/auth/callback`
   - **Selected OAuth Scopes:**
     - `Access the identity URL service (id, profile, email, address, phone)`
     - `Manage user data via APIs (api)`
     - `Manage user data via Web browsers (web)`
     - `Perform requests at any time (refresh_token, offline_access)`
     - `Access chatbot services (chatbot_api)`
     - `Access the Salesforce API Platform (sfap_api)`
   - **Flow / Security Settings:**
     - **Require Proof Key for Code Exchange (PKCE):** Enabled
     - **Require secret for Web Server Flow:** Enabled
     - **Require secret for Refresh Token Flow:** Enabled
3. **Policies:**
   - **Permitted Users:** Configured for authorized org users (or pre-authorized via Profile / Permission Set).
4. **Credentials:**
   - **Consumer Key** (`SF_CLIENT_ID`) and **Consumer Secret** (`SF_CLIENT_SECRET`) stored strictly in `server/.env` (local) and Netlify Environment Variables (production) — never committed to Git.

### 4.3 Agentforce Configuration
Configured in **Setup → Einstein Setup** and **Setup → Agents**:
1. **Agent:** `CRM Summary Agent` (Employee Agent, `BotDefinition` ID `0Xx...`, Active).
2. **Apex Invocable Action (`CRMAgentSummaryAction`):** `@InvocableMethod` class querying record counts and recent records across **Account**, **Opportunity**, **Lead**, **Contact**, and **Case**, plus Account-specific related records (`Contacts`, `Opportunities`, `Cases`).
3. **Permission Set (`CRM Agent Access`):** Grants **Agent Access** to `CRM Summary Agent` and Read permissions across the 5 standard objects for the authenticated user.

---

## 5. Authentication & Session Security

```mermaid
sequenceDiagram
    participant B as Browser (React)
    participant S as Express / Netlify Function
    participant SF as Salesforce OAuth 2.0

    B->>S: GET /auth/login
    S->>S: Generate code_verifier, SHA-256 code_challenge, CSRF state
    S-->>B: Set encrypted sf_session cookie + 302 Redirect to /services/oauth2/authorize
    B->>SF: User authenticates in Salesforce
    SF-->>B: 302 Redirect to /auth/callback?code=...&state=...
    B->>S: GET /auth/callback
    S->>SF: POST /services/oauth2/token (code, code_verifier, client_id, client_secret)
    SF-->>S: access_token, refresh_token, instance_url, id
    S->>SF: GET identityUrl (fetch displayName, username, email)
    S-->>B: Store tokens in AES-256-GCM HttpOnly cookie + 302 Redirect to Frontend
```

### Code Highlights

1. **PKCE Generation & Authorization URL** (`server/src/salesforceClient.js`):
   ```javascript
   export function generatePkcePair() {
     const codeVerifier = crypto.randomBytes(32).toString('base64url');
     const codeChallenge = crypto.createHash('sha256').update(codeVerifier).digest('base64url');
     const state = crypto.randomBytes(24).toString('base64url');
     return { codeVerifier, codeChallenge, state };
   }
   ```
   - `buildAuthorizeUrl` omits `scope` unless `SF_OAUTH_SCOPES` is explicitly set, allowing Salesforce to grant all scopes configured on the External Client App without `invalid_scope` mismatches.

2. **Stateless AES-256-GCM Encrypted Cookie Session** (`server/src/cookieSession.js`):
   - Encrypts `{ accessToken, refreshToken, instanceUrl, issuedAt, user }` using `SHA-256(SESSION_SECRET)` as a 256-bit key and a random 12-byte IV (`aes-256-gcm`).
   - Sets `HttpOnly`, `Path=/`, `Max-Age=28800` (8 hours), `SameSite=Lax` (or `None` for cross-origin HTTPS), and `Secure` over HTTPS.
   - Enables stateless serverless execution on Netlify Functions without external Redis/database session storage.

3. **Automatic Token Refresh on `401`** (`server/src/salesforceClient.js` — `sfRequest`):
   - When any Salesforce REST call returns HTTP `401` and a `refreshToken` is present, `sfRequest` calls `refreshAccessToken(refreshToken)` (`grant_type=refresh_token`, omitting `scope` per RFC 6749), updates `req.session.sf.accessToken`, saves the updated cookie, and retries the API request once transparently.

---

## 6. Backend REST API Reference

### Authentication Endpoints (`server/src/routes/auth.js`)
| Method & Path | Description |
|---|---|
| `GET /auth/login` | Initializes PKCE + CSRF `state` in session cookie and redirects to Salesforce `/services/oauth2/authorize` |
| `GET /auth/callback` | Validates `state`, exchanges `code` + `code_verifier` for tokens, fetches user identity, persists encrypted session |
| `GET /auth/status` | Returns `{ authenticated, instanceUrl, loginUrl, user }` |
| `POST /auth/logout` | Best-effort revokes Salesforce token (`/services/oauth2/revoke`) and destroys `sf_session` cookie |

### Salesforce Standard Objects CRUD Endpoints (`server/src/routes/salesforce.js`)
All `/api/*` routes enforce `requireAuth` (`401` if unauthenticated) and restrict objects to `SUPPORTED_OBJECTS`: `Account`, `Opportunity`, `Lead`, `Contact`, `Case`.

| Method & Path | Description |
|---|---|
| `GET /api/objects` | Lists the 5 supported Salesforce standard objects |
| `GET /api/objects/:objectName/describe` | Queries Salesforce `/sobjects/:objectName/describe` (cached 5 min in memory per `instanceUrl`), filters out `Id` & compound types (`address`, `location`, `base64`, `complexvalue`), returns 5–10 `defaultFields` + full field metadata (including `picklistValues` & `requiredForCreate`) |
| `GET /api/objects/:objectName/records` | Validates 5–10 requested fields, queries `PAGE_SIZE + 1` (`21`) records ordered by `CreatedDate DESC, Id DESC` (`OFFSET` up to 2,000; ISO-8601 keyset cursor fallback beyond 2,000), returns 20 records + `hasMore`, `nextOffset`, `nextCursor`, and `totalCount` |
| `GET /api/objects/:objectName/records/:id` | Validates 15/18-char Salesforce ID and fetches full record via `GET /sobjects/:objectName/:id` |
| `POST /api/objects/:objectName/records` | Sanitizes payload against `createable` metadata and typed coercion, creates record via `POST /sobjects/:objectName` |
| `PATCH /api/objects/:objectName/records/:id` | Sanitizes payload against `updateable` metadata (preserving `nillable` checks), updates via `PATCH /sobjects/:objectName/:id` |
| `DELETE /api/objects/:objectName/records/:id` | Deletes record via `DELETE /sobjects/:objectName/:id` |

### Agentforce & Assistant Endpoints (`server/src/routes/agent.js`)
| Method & Path | Description |
|---|---|
| `GET /api/agent/info` | Resolves `BotDefinition` (`0Xx...`), `developerName`, `actionName`, and `isActive` status |
| `POST /api/agent/session` | Initializes chat session using the 3-tier strategy below |
| `POST /api/agent/message` | Sends prompt, preserves multi-turn `sessionId` (`nextSessionId`), returns formatted reply |
| `DELETE /api/agent/session/:sessionId` | Ends active Agent API v1 session (best-effort) |

**Code Highlight — Agent ID Resolution & 3-Tier Invocation** (`server/src/routes/agent.js`):
1. **ID & API Name Discovery (`resolveAgentInfo`):**
   - Queries `BotDefinition` (`SELECT Id, DeveloperName, MasterLabel FROM BotDefinition ORDER BY CreatedDate DESC`) and active `BotVersion` records, filtering out `Copilot_for_Salesforce`.
   - Also queries `/services/data/v64.0/actions/custom/generateAiAgentResponse` to discover the exact `actionName` (Agent API Name).
2. **Tier 1 (`agent-action`):** Invokes Salesforce's `generateAiAgentResponse` Invocable Action REST endpoint by Agent API Name (`POST /services/data/v64.0/actions/custom/generateAiAgentResponse/<actionName>`) with `{ inputs: [{ userMessage, sessionId }] }`.
3. **Tier 2 (`agentforce`):** Calls `POST https://api.salesforce.com/einstein/ai-agent/v1/agents/{agentId}/sessions` with `bypassUser: false` (for Employee Agents).
4. **Tier 3 (`live-crm` fallback):** If Salesforce returns `404`/`403` on the external Agent endpoints (e.g., External Client App Employee Agent restrictions), executes live SOQL queries across all 5 objects (including Account-specific lookups with related Contacts, Opportunities, and Cases) using the authenticated External Client App OAuth token.

---

## 7. Frontend Architecture (`client/`)

- **Fixed-Viewport Workspace (`client/src/styles.css`):**
  - `.app-shell` is locked to `height: 100vh; overflow: hidden;` so the outer screen never scrolls.
  - Topbar, object toolbar, and table column headers (`thead th { position: sticky; top: 0; }`) remain fixed while **only** `.table-scroll` (records) or `.claude-thread` (AI chat messages) scrolls internally.
- **Dynamic Object Switcher (`ObjectDropdown.jsx`):**
  - Custom accessible icon dropdown containing `Home`, `Lead`, `Account`, `Contact`, `Opportunity`, and `Case`.
- **20-Record Infinite Scroll (`App.jsx`):**
  - Loads 20 records initially via `loadFirstPage` and triggers `loadNextPage` automatically on scroll end inside `.table-scroll` using `IntersectionObserver` (`root: tableScrollRef.current`, `rootMargin: '80px'`) paired with an `onScroll` bottom-threshold listener.
- **Dynamic Field Picker (`FieldSelector.jsx`) & CRUD Modals (`RecordModal.jsx`, `FieldInput.jsx`):**
  - Enforces minimum **5** and maximum **10** selected columns; supports resetting to object defaults.
  - Automatically renders Salesforce `picklist` dropdowns, `date`, `datetime-local`, `number`, `boolean` checkboxes, `textarea`, and mandatory `requiredForCreate` fields.
  - Each row ends with a sticky `Actions` column containing `RowActionMenu.jsx` (`•••` menu with **View**, **Edit**, and **Delete**).
- **Home AI Assistant (`HomeView.jsx`):**
  - Claude-style light Salesforce UI with centered prompt composer in empty state, quick-prompt chips, docked bottom composer during active chats, `New chat` reset, and one-click `Copy` on responses.

---

## 8. Deployment & Local Development

### Local Setup
1. Configure `server/.env` from `server/.env.example`:
   ```env
   PORT=4000
   FRONTEND_URL=http://localhost:5173
   SESSION_SECRET=<random-secret-string>
   SF_LOGIN_URL=https://<your-domain>.my.salesforce.com
   SF_CLIENT_ID=<external-client-app-consumer-key>
   SF_CLIENT_SECRET=<external-client-app-consumer-secret>
   SF_REDIRECT_URI=http://localhost:4000/auth/callback
   SF_API_VERSION=v61.0
   SF_OAUTH_SCOPES=
   SF_AGENT_ID=<agent-id-or-container-id>
   ```
2. Install dependencies and run both servers concurrently:
   ```powershell
   npm run install:all
   npm run dev
   ```
   - Frontend: `http://localhost:5173`
   - Backend: `http://localhost:4000` (health check: `GET /health`)

### Netlify Serverless Deployment (`netlify.toml`)
- **Build command:** `npm run build` (installs `server` & `client` dependencies and builds `client/dist`)
- **Publish directory:** `client/dist`
- **Functions directory:** `netlify/functions` (`node_bundler = "esbuild"`)
- **Rewrites:** `/auth/*` and `/api/*` rewrite (`status = 200`, `force = true`) to `/.netlify/functions/server/*`; `/*` rewrites to `/index.html`.
- **Required Netlify Environment Variables:**
  - `SF_LOGIN_URL`
  - `SF_CLIENT_ID`
  - `SF_CLIENT_SECRET`
  - `FRONTEND_URL` (e.g., `https://<your-site>.netlify.app`)
  - `SF_REDIRECT_URI` (e.g., `https://<your-site>.netlify.app/auth/callback`)
  - `SESSION_SECRET`
  - `SF_AGENT_ID` / `SF_AGENT_API_NAME` *(optional)*

---

## 9. Client Handover Checklist
- [ ] Confirm **Callback URL** in Salesforce External Client App Manager matches your deployed URL (`https://<your-site>.netlify.app/auth/callback`).
- [ ] Confirm all required **Environment Variables** are configured in Netlify Dashboard (never commit `server/.env` to Git).
- [ ] Verify Salesforce User has Read/Create/Edit/Delete object permissions and `CRM Agent Access` Permission Set assigned.
- [ ] Rotate any OAuth Consumer Secrets or GitHub Personal Access Tokens that were shared during development before final production handover.
