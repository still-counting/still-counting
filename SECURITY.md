# Security

## What it can do in your repo

| Permission | Why |
|---|---|
| `contents: write` | Publish the card to its own branch |
| `issues: read`, `pull-requests: read` | Count issues and pull requests |

GitHub cannot limit write access to one branch. The code that writes is `src/publish.mjs`, and it writes only to the branch you choose. It refuses to replace your main branch, or any branch it did not create.

- It contacts GitHub's API and nothing else.
- It has no dependencies and no build step. The code you read is the code that runs.
- It never runs code from your repo or from pull requests.
- Commit email addresses are used for counting and are never published.

## Staying safe

Pin the action to a full commit, as the example does. A tag can be moved to different code; a commit cannot.

## Reporting a problem

Use **Report a vulnerability** on the repo's Security tab. Please do not open a public issue.
