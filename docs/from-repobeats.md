# Replace a Repobeats card

Takes about three minutes. First compare your current card with GitHub on [the checker page](https://still-counting.github.io/still-counting/), to see whether switching is worth it.

## What changes

| Repobeats | still-counting |
|---|---|
| Last 30 days | Last 28 complete days, compared with the 28 before |
| Pull requests opened and closed | Pull requests opened |
| Issues opened and closed | Issues opened |
| Pushes | Not shown |
| Top contributors by name | Number of contributors, with names on the page behind the card |
| – | Stars |
| Drawn on Axiom's servers | Drawn in your repo by GitHub Actions |
| One line to add | One workflow file and one snippet |

Stay with Repobeats if you want pushes or contributor names on the card itself, or if you cannot allow a workflow to write to the repo.

## Switch

1. Copy [`still-counting.yml`](../examples/still-counting.yml) to `.github/workflows/`.
2. Open the Actions tab, choose **README card** and run it.
3. Copy the snippet from the run's summary.
4. In your README, replace the line containing `repobeats.axiom.co/api/embed/` with the snippet.
5. If you installed the Repobeats GitHub App only for this card, you can remove it in Settings > Integrations > GitHub Apps.

## Go back

Restore the old README line, then delete the workflow file and the `still-counting` branch.
