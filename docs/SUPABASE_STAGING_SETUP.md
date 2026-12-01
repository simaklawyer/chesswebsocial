# Supabase staging setup

Project reference: `paoprrkctrfsigygesqn`.

The repository is configured for this project in `supabase/config.toml`. The staging deploy workflow is manual and targets only this project:

`.github/workflows/supabase-staging-deploy.yml`

## One-time GitHub setup

In GitHub, open **Settings → Environments → New environment** and create `staging`.

Add these environment secrets under **Settings → Environments → staging → Environment secrets**:

- `SUPABASE_ACCESS_TOKEN`: a Supabase personal access token created in the Supabase account settings.
- `SUPABASE_DB_PASSWORD`: the database password for this Supabase project.

Do not put either value in source code, commit history, chat, or frontend `VITE_*` variables. Do not use the publishable key as either secret. Never use a service-role/secret API key as a substitute.

## Manual deployment

1. Open **Actions → Supabase Staging Deploy**.
2. Select **Run workflow** and the branch `integration/phase-1-verified-core`.
3. Enter exactly `DEPLOY-STAGING` in the confirmation field.
4. Run the workflow and inspect both the migration and Edge Function deployment steps.

The workflow links the project, applies the checked-in migrations, and deploys the `game-action` Edge Function. It does not merge the PR or modify `main`.

## Browser application configuration

The frontend uses these public build-time variables:

- `VITE_SUPABASE_URL=https://paoprrkctrfsigygesqn.supabase.co`
- `VITE_SUPABASE_PUBLISHABLE_KEY`: the project's `sb_publishable_...` key.

These are public client configuration values. They are not database credentials. Supply them through the hosting provider's build environment (or a local ignored `.env.local` file for development).

## Validation still required after deployment

A successful CLI deployment is not proof that the live service is fully validated. Test Auth, RLS with ordinary authenticated users, RPC permissions, Realtime delivery, and two independent browser clients before treating staging as accepted. Keep the pull request in Draft until those checks pass.
