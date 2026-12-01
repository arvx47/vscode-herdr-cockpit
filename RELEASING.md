# Releasing

1. Set `version` in `package.json` (and `plugin/herdr-plugin.toml` when the plugin changed), and turn the
   CHANGELOG's "Unreleased" section into that version.
2. Commit, push, then tag: `git tag -a v0.4.0 -m "Herdr Workspaces v0.4.0" && git push origin v0.4.0`.
3. The **Publish** workflow (`publish.yml`; its **Publish VSIX to GitHub** and **Publish to Marketplace** jobs) tests and packages the extension, creates the GitHub release with
   `herdr-workspaces.vsix` (the Herdr plugin downloads that name), and publishes to the VS Code Marketplace (one-time setup below).
   Re-running it is safe: the release's files are replaced and the Marketplace skips a version it already has.

If publishing fails, upload the `.vsix` from the release by hand on the Marketplace's publisher page
(**⋯ → Update**). Cursor, Kiro and Positron don't use the Marketplace: there, install the `.vsix` from the release.

## VS Code Marketplace: Trusted Publishing (one-time setup)

The workflow publishes with the Marketplace's
[Trusted Publishing](https://developer.microsoft.com/blog/trusted-publishing-visual-studio-marketplace/): GitHub
hands the job a short-lived identity token, and the Marketplace exchanges it for one that lasts up to 15 minutes,
only for the repository, workflow and environment in the publisher's policy. No token or secret is stored, and
no Azure setup is needed.

1. **Turn on Actions.** This repository is a fork: open its **Actions** tab, and if it asks, enable the workflows.
2. **GitHub environment.** In the repository: **Settings → Environments → New environment** `marketplace`.
   Under **Deployment branches and tags**, choose **Selected branches and tags** and add only the tag pattern
   `v*`, so nothing else can use it.
3. **Marketplace policy.** On https://marketplace.visualstudio.com/manage/publishers/arvx47, open
   **Trusted Publishing**, expand **Create**, fill in these values and select **Create**:

   | Field | Value |
   |---|---|
   | Policy name | `Publish workflow` |
   | Repository owner | `arvx47` |
   | Repository | `vscode-herdr-workspaces` |
   | Workflow | `publish.yml` |
   | Environment | `marketplace` |

The next tag publishes to the Marketplace. Re-running an older tag's workflow uses the workflow file from
that tag, so only tags that include this setup can publish this way. If the repository, `publish.yml` or the
environment is renamed, update the policy too.
