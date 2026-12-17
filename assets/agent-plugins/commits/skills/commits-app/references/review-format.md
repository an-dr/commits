# Review file format

One review is one file, `.commits/reviews/<id>.json`, in UTF-8.

```json
{
  "schemaVersion": 1,
  "id": "20260115T093000Z-a1b2",
  "target": {
    "kind": "branch",
    "base": "1f0e6c2b9d3a4f5e8c7b6a5948372615f0e1d2c3",
    "head": "9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d3e2f1a0b",
    "branch": "feat/search",
    "baseLabel": "main",
    "headLabel": "feat/search",
    "diff": "merge"
  },
  "createdAt": "2026-01-15T09:30:00.000Z",
  "updatedAt": "2026-01-15T09:30:00.000Z",
  "verdict": "inProgress",
  "reviewedFiles": [],
  "threads": [
    {
      "id": "t-1",
      "file": "src/search.ts",
      "startLine": 12,
      "endLine": 13,
      "anchorText": [
        "  const limit = options.limit || 50;",
        "  return items.slice(0, limit);"
      ],
      "outsideDiff": false,
      "status": "open",
      "comments": [
        {
          "id": "c-1",
          "author": "Claude Code",
          "body": "A limit of 0 returns 50 items, because 0 is falsy. Use `??` instead of `||`.",
          "createdAt": "2026-01-15T09:30:00.000Z"
        }
      ]
    }
  ]
}
```

| Field                              | Rule                                                                                                                                                |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `schemaVersion`                    | `1`. Do not write to a file that has another version.                                                                                               |
| `id`                               | The UTC creation time, `-`, and four characters of `0-9a-z`. It is also the file name.                                                              |
| `target.kind`                      | `branch`, `commit`, or `range`.                                                                                                                     |
| `target.base`, `target.head`       | Full commit hashes. For a single commit, `base` is its first parent.                                                                                |
| `target.diff`                      | `merge` for a branch, with the merge base as `base`; `full` for a commit or a range.                                                                |
| `branch`, `baseLabel`, `headLabel` | Names to show. Give `branch` only for a branch review.                                                                                              |
| `file`                             | Path from the repository root, with forward slashes, as it is at `head`.                                                                            |
| `startLine`, `endLine`             | Lines of the file at `head`, counted from 1. A comment about a deletion goes on the nearest line that remains.                                      |
| `anchorText`                       | The exact text of those lines at `head`, one entry per line. Take it from `git show <head>:<file>`; Commits finds the lines by it after they moved. |
| `outsideDiff`                      | `true` when the lines are not part of the change.                                                                                                   |
| `status`                           | `open` or `resolved`.                                                                                                                               |
| `comments[0]`                      | The finding. Later entries are replies.                                                                                                             |
| `author`                           | Your agent's name, never the user's.                                                                                                                |
| thread and comment `id`            | Any text that is unique in the file.                                                                                                                |

## Writing the file

- When `.commits/` does not exist, first create it with a `.gitignore` that holds the single line `*`.
- Write the whole file to a temporary name in the same folder, without the `.json` ending, and rename it, so that Commits never reads half of it.
- Set `updatedAt` on every change.
- Keep fields you do not know.
- Commits shows the review after its next refresh, which the user can ask for with a right-click on the repository state beside the repository selector.
