# HashBin.org

<p align="center">
  <img src="frontend/img/hashbin-logo.png" alt="HashBin logo" width="256">
</p>

**Content distribution platform using 256t hash-based addressing**

[![Deploy Status](https://github.com/curtcox/hashbin.org/actions/workflows/deploy.yml/badge.svg)](https://github.com/curtcox/hashbin.org/actions/workflows/deploy.yml)

## Overview

HashBin.org is a content distribution platform built on Cloudflare's edge computing infrastructure. Users can publish content that others can retrieve using cryptographic hashes. The system operates on a pay-to-publish, free-to-download model with time-based retention and a fair content contestation mechanism.

### Key Features

- **256t Content Addressing**: Permanent, verifiable content addressing using 256t specification
- **Free Public Access**: All published content is freely accessible to everyone
- **Sign-in**: Google or GitHub through Clerk, or devicebasedauth.org alone, with no Clerk account needed (Apple and Microsoft are supported by Clerk but not enabled)
- **Browser Publishing**: Approve each save on HashBin without giving the client credentials, or opt into a capped DPoP allowance for silent saves
- **Verified Browser SDK**: Verify retrieved bytes and returned CIDs; pin an immutable SDK release with SRI
- **API Key Management**: Generate up to 25 scoped API keys for programmatic access
- **Device-bound credentials**: Accepts [devicebasedauth.org](docs/devicebasedauth.md) credentials in place of API keys or as a device session
- **Transparent Operation**: Public records and open source codebase
- **Pay-per-Retention**: Sustainable model at $0.0285 per GB per month plus $0.000465 per upload

## Technology Stack

- **Runtime**: Cloudflare Workers (serverless edge computing)
- **Storage**: Cloudflare R2 (S3-compatible object storage)
- **Database**: Cloudflare Durable Objects (distributed, transactional)
- **Authentication**: Clerk (OAuth provider management)
- **Frontend**: Vanilla HTML/CSS/JavaScript (ES6 modules, no build step)
- **Language**: JavaScript (ES modules)
- **Deployment**: GitHub Actions + Wrangler CLI

## Project Status

**See [TASKS.md](TASKS.md)** — the single source of truth for what's done, what blocks launch, and what's next.
Run `npm run status` to list what can be worked on now.

Upload/download, account authentication, scoped keys, payments, retention, disputes and browser
publishing are implemented. Check `TASKS.md` for launch readiness and outstanding operational
acceptance, including live-provider browser testing for the hosted save flow.

## Quick Start

### Prerequisites

- Node.js 22+ and npm (wrangler 4 requires it)
- Nothing else for local development. Deploying needs a Cloudflare account (paid plan for
  Durable Objects and R2), Clerk and Stripe.

### Local Development

Local mode runs the whole stack with local sign-in and payments, no Clerk, Stripe or
Cloudflare account:

```bash
git clone https://github.com/curtcox/hashbin.org.git
cd hashbin.org
npm install
cp .dev.vars.example .dev.vars   # then replace the placeholder secrets with random values
npm run dev:local                # http://localhost:8787
```

Click **Sign In** and enter any username, or send `Authorization: LocalDev <user_id>` with API
requests. `npm run test:unit` needs no server. See
[docs/local-development.md](docs/local-development.md) for details, and use `npm run dev`
instead only when you want real Clerk and Stripe test keys in `.dev.vars`.

### Available Scripts

- `npm run dev` - Start local development server (needs Clerk/Stripe test keys in `.dev.vars`)
- `npm run dev:local` - Start local development with local auth/payments
- `npm run test:unit` - Unit tests (Vitest; no server needed)
- `npm run lint` - ESLint for `src/`, `workers/`, `scripts/`, `frontend/js/` and `frontend/sdk/`
- `npm run check:file-sizes` - Per-type file size limits (also run by the pre-push hook and CI)
- `npm test` - Unit tests (the same as `npm run test:unit`)
- `npm run status` - Tasks in `TASKS.md` that can be worked on now
- `npm run verify:production` - Strict post-deploy checks for all three production origins

Working in this repo as an agent or new contributor? Start with [AGENTS.md](AGENTS.md).

## Architecture

### High-Level Components

```
┌─────────────────────────────────────────────────────────────┐
│                    API Layer (Cloudflare Workers)            │
│  - Authentication & Authorization                            │
│  - Content upload (downloads served from 256t.us)            │
│  - Payment processing (Stripe)                               │
│  - Dispute management                                        │
└──────────────────┬──────────────────────────────────────────┘
                   │
      ┌────────────┼────────────┬─────────────┐
      │            │            │             │
┌─────▼─────┐ ┌───▼────┐ ┌────▼─────┐ ┌────▼──────┐
│ R2 Storage│ │ Durable│ │ Clerk    │ │  GitHub   │
│ (Content) │ │ Objects│ │ (Auth)   │ │ (CI/CD)   │
└───────────┘ └────────┘ └──────────┘ └───────────┘
```

### Workers

| Worker | Code | Serves |
|--------|------|--------|
| `hashbin-worker-prod` | `src/`, `frontend/` | `hashbin.org`: API, static frontend, cron jobs, Durable Objects |
| `256t-content-prod` | `workers/256t-content/` | `256t.us`: content downloads, isolated from sessions |
| `hashbin-run-prod` | `workers/run-origin/` | `hashbin.app`: hosted sandbox origins for registered apps |

The deploy workflow publishes these three on every push to `main`. Separately, manually
dispatched workflows publish static first-party editors on `*.hashbin.page` and
`pages.hashbin.us` ([owned-app hosting](docs/owned-app-hosting.md)) and the AI credential host
`ai.hashbin.page` ([AI host](docs/ai-host.md)).

### Durable Objects

State lives in 21 Durable Object classes bound in `wrangler.toml`: 20 in `src/durable-objects/`
and the vendored devicebasedauth.org replay cache.
The central ones are **ContentMetadata** (per-CID records, retention, allowances),
**UserProfile** (accounts, balances, API keys, OAuth grants), **ApplicationRegistry**
(registered apps and DPoP replay receipts), **PaymentRecord**, **DisputeRecord**/**DisputeIndex**
(content reports) and **BackupIndex** (nightly metadata snapshots).

## API Documentation

### Authentication

Browser clients should use **hosted per-save approval** with `publish()` unless they need silent saves.
The app receives a verified CID and never holds a credential. For autosave, use the hosted SDK's
`authorize()` and `save()` with a limited allowance.

| Credential | Header | Access |
| --- | --- | --- |
| Account session | `Authorization: Bearer <clerk-jwt>` | Account management and first-party actions |
| SDK app allowance | `Authorization: DPoP <access-token>` plus `DPoP: <proof>` | Approved scopes within the grant's caps and expiry |
| API key | `Authorization: ApiKey hbk_…` or `X-API-Key: hbk_…` | Chosen scopes and caveats |
| Raw unbound OAuth token | `Authorization: Bearer <access-token>` | Approved grant; no device binding |
| devicebasedauth.org credential | `Authorization: DBA <credential>` plus `DPoP: <proof>` | Linked account's `hashbin:` scopes; `hashbin:session` makes it a device session ([guide](docs/devicebasedauth.md)) |

Access tokens last 15 minutes. New refresh tokens have a seven-day idle timeout and a 90-day
family maximum; every refresh requires `client_id`. Reusing a rotated refresh token revokes
the grant. The SDK verifies CIDs, serializes refreshes and supports `maxCostCents` on uploads.

See [browser client safety and migration](docs/browser-client-safety.md), the
[published SDK guide](https://hashbin.org/docs/sdk), and the [API reference](docs/API.md).

### Core Endpoints

#### Public Endpoints (No Authentication)
- `GET /` - Home page (the static frontend)
- `GET /health` - Health check with component status
- `GET /api/content/{hash}` - Content metadata
- `GET https://256t.us/{hash}` - Download content (separate origin)

#### Authentication Endpoints
- `GET /api/auth/session` - Get current session info
- `POST /api/auth/logout` - Invalidate Clerk session
- `POST /api/auth/apikeys` - Create new API key
- `GET /api/auth/apikeys` - List user's API keys
- `DELETE /api/auth/apikeys/{key_id}` - Revoke API key
- `DELETE /api/auth/account` - Delete user account (requires 2FA)

See [docs/API.md](docs/API.md) for complete API reference documentation.

## Rate Limits

The API applies per-minute limits of 100 requests (anonymous, per IP), 1,000 (per account) and
500 (per API key, within the account limit). These counters live in each Worker isolate's memory
(`src/auth/middleware.js`), so they are best-effort rather than global. Download volume on
256t.us is bounded separately by prepaid download allowances ([cost safety](docs/cost-safety.md)).

## Security

- **Credential-free saves**: HashBin Publish binds a five-minute, single-use approval to the exact bytes and price
- **Allowances**: Non-extractable browser keys constrain SDK tokens with DPoP; shared-origin scripts can still use the key while running
- **Recovery**: Per-grant activity, in-app security notifications, server-side disconnect and revoke-all app access

- **API Key Storage**: Keys are hashed with SHA-256 before storage
- **Session Security**: Clerk handles JWT validation and CSRF protection
- **Rate Limiting**: Per-user and per-key limits prevent abuse
- **Key Expiration**: API keys default to 90 days and last at most one year
- **Account Deletion**: Requires 2FA confirmation

See [done/user_authorization.md#security-considerations](done/user_authorization.md#security-considerations) for details.

## Production Deployment

### Prerequisites
1. Cloudflare account with Workers paid plan ($5/month minimum)
2. Clerk account with OAuth providers configured
3. GitHub repository secrets configured

### Deployment Steps

Every push to `main` runs the tests and deploys (`.github/workflows/deploy.yml`); the workflow
pushes Worker secrets from GitHub secrets. See [docs/deployment.md](docs/deployment.md) for a
fork and [todo/deployment_setup.md](todo/deployment_setup.md) for hashbin.org itself.

Quick summary:
1. Configure OAuth providers in Clerk Dashboard
2. Generate an OAuth signing key: `./scripts/generate-oauth-signing-key.sh`
3. Add the GitHub secrets checked by the workflow's "Verify required secrets" step
   (including `CLERK_SECRET_KEY`, `CLERK_PUBLISHABLE_KEY`, `OAUTH_SIGNING_KEY`,
   `DOWNLOAD_TOKEN_SECRET`, Stripe keys)
4. Push to `main` (or rerun the workflow: `gh workflow run deploy.yml --ref main`)
5. Verify: `npm run verify:production`

## Testing

| Command | What it runs | Needs |
|---------|--------------|-------|
| `npm run test:unit` | Vitest unit tests (`**/*.test.js`) | nothing |
| `npm run test:e2e` | Playwright browser tests (`frontend/tests/`) | starts `npm run dev:local` if needed |
| `npm run test:hosted` | Hosted sandbox tests in Chromium/WebKit | Playwright browsers |
| `npm run test:dom` | Opaque DOM sandbox and verified offline tests in Chromium/WebKit | Playwright browsers |
| `npm run test:funded:local` | Native funded-download acceptance in two isolated local Workers | nothing |
| `npm run test:api` | Local API suites (`scripts/api-tests/`) | `npm run dev:local` |

Deployment CI gates on the runtime dependency audit, lint, file sizes, unit, local API, browser,
hosted-sandbox, DOM-sandbox and funded-download checks. Cost history
export/invoice reconciliation: `npm run cost-safety:report -- ...`; see
[the runbook](docs/cost-safety.md#export-and-invoice-reconciliation) and the separate
[Cloudflare](todo/cost_safety_cloudflare.md) / [Stripe](todo/cost_safety_stripe.md) operator checklists.

### Manual Testing

See [todo/manual_testing_guide.md](todo/manual_testing_guide.md) for comprehensive manual testing procedures.

## Not tried on real hardware

How long Firefox keeps a hosted app's stored data after a restart, and Safari after seven days without a visit,
was not measured. Keep anything important in a saved file or link. If you see a problem there, please open an issue.

## Documentation

- **[AGENTS.md](AGENTS.md)** - Repository map, commands and conventions for agents and contributors
- **[Documentation index](docs/README.md)** - Every guide and runbook in `docs/`
- **[Browser Client Safety](docs/browser-client-safety.md)** - Save flows, token lifetimes, shared origins, SRI and migration
- **[API Reference](docs/API.md)** - Complete API endpoint documentation with examples
- **[Frontend Deployment](docs/frontend-deployment.md)** - Frontend setup and Clerk configuration
- **[Project Status](TASKS.md)** - Launch readiness and current work
- **[Master Plan](todo/master_plan.md)** - Vision, architecture, and decisions
- **[User Authorization](done/user_authorization.md)** - Authentication system (Phase 3) ✅
- **[Login Implementation](done/login.md)** - Frontend login functionality ✅
- **[Account Management](done/account_management.md)** - Account linking and deletion
- **[Content Moderation](todo/content_moderation.md)** - Disputes and deletion (Phase 6)
- **[Deployment Guide](docs/deployment.md)** - Production deployment instructions
- **[Health Check](docs/health.md)** - Health endpoint documentation

## Contributing

This is an open-source project. Contributions are welcome!

1. Fork the repository
2. Create a feature branch
3. Make your changes with tests (see [AGENTS.md](AGENTS.md) for commands and conventions)
4. Submit a pull request

## License

MIT License - see [LICENSE](LICENSE) for details

## Support

- **Issues**: [GitHub Issues](https://github.com/curtcox/hashbin.org/issues)
- **Documentation**: [docs/README.md](docs/README.md)
- **Email**: Contact via GitHub

## Acknowledgments

Built with:
- [Cloudflare Workers](https://workers.cloudflare.com/)
- [Clerk](https://clerk.com/) for authentication
- [Wrangler](https://developers.cloudflare.com/workers/wrangler/) for deployment
- [GitHub Actions](https://github.com/features/actions) for CI/CD
