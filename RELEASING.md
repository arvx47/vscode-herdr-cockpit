# Releasing

1. Set `version` in `package.json` (and `plugin/herdr-plugin.toml` when the plugin changed), and turn the
   CHANGELOG's "Unreleased" section into that version.
2. Commit, push, then tag: `git tag -a v0.4.0 -m "Herdr Workspaces v0.4.0" && git push origin v0.4.0`.
3. The **Release** workflow tests and packages the extension, creates the GitHub release with
   `herdr-workspaces.vsix` (the Herdr plugin downloads that name), and publishes to the VS Code Marketplace once that's set up below.
   Re-running it is safe: the release's files are replaced and the Marketplace skips a version it already has.

Without that set up, upload the `.vsix` from the release by hand on the Marketplace's publisher page
(**⋯ → Update**). Cursor, Kiro and Positron don't use the Marketplace: there, install the `.vsix` from the release.

## VS Code Marketplace: Microsoft Entra ID (one-time setup)

The Marketplace no longer takes personal access tokens after 2026-12-01. The workflow signs in as an Entra ID
app registration instead: GitHub hands the job a short-lived identity token, and Entra trusts it only for this
repository's `marketplace` environment. No secret is stored anywhere, and no Azure subscription is needed.

1. **App registration.** In the Azure portal (signed in with the account that owns the Marketplace
   publisher): **Microsoft Entra ID → App registrations → New registration**. Name: `herdr-workspaces-publisher`;
   supported account types: **this organizational directory only**; no redirect URI. **Register**, then copy
   the **Application (client) ID** and the **Directory (tenant) ID** from its Overview page.
2. **Federated credential.** In the app: **Certificates & secrets → Federated credentials → Add credential**.
   Scenario: **GitHub Actions deploying Azure resources**. Organization `arvx47`, repository
   `vscode-herdr-workspaces`, entity type **Environment**, environment name `marketplace`. Name it `github-marketplace`
   and **Add**. (Its subject is `repo:arvx47/vscode-herdr-workspaces:environment:marketplace`.)
3. **GitHub environment and variables.** In the repository: **Settings → Environments → New environment**
   `marketplace`. Under **Deployment branches and tags**, choose **Selected branches and tags** and add the
   branch `main` and the tag pattern `v*`, so nothing else can use it. Then **Settings → Secrets and variables
   → Actions → Variables → New repository variable**: `AZURE_CLIENT_ID` (the client ID) and
   `AZURE_TENANT_ID` (the tenant ID). These are identifiers, not secrets.
4. **The app's Azure DevOps ID.** Run **Actions → Marketplace identity → Run workflow** (on `main`). Its
   summary shows the app's Azure DevOps profile ID.
5. **Add the app to the publisher.** On https://marketplace.visualstudio.com/manage/publishers/arvx47,
   open **Members → Add**, paste that ID, and give it the **Contributor** role.

The next tag publishes to the Marketplace. To publish an existing tag, re-run its Release workflow.
