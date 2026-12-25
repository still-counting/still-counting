# Replace an OSS Insight widget

OSS Insight shut down on 4 December 2026. Its widgets show either their last snapshot or a shutdown notice.

## Which widget do you have?

Look for `ossinsight.io/widgets/official/` in your README. The name after it tells you what to do.

| Widget | Replacement |
|---|---|
| `compose-last-28-days-stats` | **still-counting.** The same four numbers |
| `compose-recent-active-contributors`, `compose-recent-top-contributors`, `compose-contributors` | [contrib.rocks](https://contrib.rocks) for faces. still-counting shows how many people contributed |
| `analyze-repo-stars-history` | [star-history.com](https://star-history.com) for all time. still-counting shows the last 28 days |
| `compose-org-active-contributors`, `compose-org-participants-growth` | No direct replacement: still-counting covers one repo, not a whole organization |
| `compose-user-dashboard-stats` | Not covered: that is a card about a person |

Removing the widget is a perfectly good answer too.

## Switch from "last 28 days"

1. Copy [`still-counting.yml`](../examples/still-counting.yml) to `.github/workflows/`.
2. Open the Actions tab, choose **README card** and run it.
3. Copy the snippet from the run's summary.
4. In your README, replace the whole `<a>` or `<picture>` block that mentions `compose-last-28-days-stats` with the snippet.

The numbers may differ from your old widget. still-counting counts contributors from commits on the default branch and leaves out bots.
