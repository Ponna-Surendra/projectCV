# Salesforce CRUD Explorer

A full-stack web application (React + Vite frontend, Node.js + Express backend) that connects to Salesforce via **OAuth 2.0 (Authorization Code + PKCE)** using a Salesforce **External Client App** and performs full **CRUD** operations across **Account**, **Opportunity**, **Lead**, **Contact**, and **Case**.

## Features
- **OAuth 2.0 External Client App Login**: Secure server-side Authorization Code + PKCE token exchange with automatic access token refresh and logout revocation.
- **Standard Object Dropdown**: Switch between `Account`, `Opportunity`, `Lead`, `Contact`, and `Case`.
- **Dynamic Field Selection (5–10 Fields)**: Fetches object metadata via Salesforce `describe` API, selects sensible default fields (5–10), and allows customizing between 5 and 10 displayed fields.
- **Infinite Scroll Pagination**: Loads **20 records at a time** and automatically fetches the next 20 records on scroll end.
- **Full CRUD Operations**: Create new records, View full record details, Edit/Update fields (including dynamic picklists, dates, numbers, and booleans), and Delete records with confirmation.

## Project Structure
- `server/` — Express backend handling OAuth 2.0 (`/auth/*`) and Salesforce REST API proxy (`/api/*`)
- `client/` — React + Vite frontend UI
- `scripts/dev.js` — Starts both server (`:4000`) and client (`:5173`) together

## Before Running: Verify Your Salesforce External Client App Callback URL
In Salesforce Setup → **External Client App Manager** → your app → **Settings → OAuth Settings**, make sure:
1. **Callback URL** includes:
   `http://localhost:4000/auth/callback`
2. **Selected OAuth Scopes** includes at least:
   - `Manage user data via APIs (api)`
   - `Perform requests at any time (refresh_token, offline_access)`
3. **Policies → Permitted Users** is set to **All users may self-authorize** (or your user's Profile/Permission Set is assigned to the External Client App).

## Configuration
Your Salesforce credentials are already configured in `server/.env`:
- `SF_LOGIN_URL=https://orgfarm-36527d6f5c-dev-ed.develop.my.salesforce.com`
- `SF_CLIENT_ID` and `SF_CLIENT_SECRET`
- `SF_REDIRECT_URI=http://localhost:4000/auth/callback`

## Install & Run
From the project root (`c:\Users\Surendra Ponna\Desktop\project\CV`):

```powershell
npm run install:all
npm run dev
```

Then open **http://localhost:5173** in your browser and click **Login with Salesforce**.
