# still-counting

A README card of your repo's last 28 days: stars, pull requests, contributors and issues, each compared with the 28 days before. **Every number can be checked:** select the card to see where each one comes from on GitHub.

It runs in your own repo with GitHub Actions. There is no outside server.

> **Not released yet.** The setup below works once version 1.0.0 is out. Until then, you can [preview the card for any public repo](https://still-counting.github.io/still-counting/).

## Set it up

1. Copy [`examples/still-counting.yml`](examples/still-counting.yml) to `.github/workflows/`.
2. Open the Actions tab, choose **README card** and run it once.
3. Paste the snippet from the run's summary into your README.

The card updates daily. It lives on its own `still-counting` branch, which holds one commit and is replaced each time. Your other branches are never touched.

## Is it right for your project?

It suits projects with regular activity. If yours is quiet, the card will say so.

## How the numbers are counted

They are read directly from your repo through GitHub's API, not from GitHub's public event feed, which can miss activity.

- **Period:** the last 28 days that are complete, so the newest day shown is yesterday or the day before.
- **Stars:** stars given in the period that are still there. GitHub's star days follow US Pacific time; everything else uses UTC.
- **Pull requests and issues:** everything opened in the period, including by bots.
- **Contributors:** people who wrote or co-wrote commits on the default branch. Known coding agents and accounts marked or named as bots are left out; a bot with an ordinary name cannot be told apart from a person. People without a linked GitHub account are counted by commit email, which is never published.
- **Orange line:** the daily average for the matching week, 28 days earlier.

If GitHub is having trouble, the last good card stays. If one kind of data is no longer available, only that tile is left off. It never shows a partial count: a repo with more than 15,000 pull requests, issues or commits to read for one tile goes without that tile. Issues or pull requests that are switched off are left out too.

## Settings

| Input | Default | |
|---|---|---|
| `branch` | `still-counting` | Branch that holds the card |
| `token` | built-in token | Only needed if your organization limits the built-in one |

## If something blocks it

- **"The workflow may not write to this repo":** check that the workflow has `permissions: contents: write`.
- **"A branch rule blocked…":** in Settings > Rules, exclude the `still-counting` branch from rules that cover all branches.
- **The card stopped updating:** GitHub can pause schedules in public repos after 60 days without activity. Open the workflow in the Actions tab and enable it.
- **Private repos** are not supported.

## Remove it

Delete the workflow file, the `still-counting` branch and the snippet in your README. Nothing else is left behind.

## Try it on any public repo

Needs Node 22 or newer, and `gh auth login` or a `GITHUB_TOKEN`.

    node src/cli.mjs RSSNext/Folo preview/Folo

## Check the accuracy yourself

    npm test
    node scripts/accuracy.mjs

The second command compares the card with GitHub's own search and commit lists on 22 real projects.
