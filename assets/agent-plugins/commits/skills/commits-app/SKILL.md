---
name: commits-app
description: Work with Commits, the Git client. Use when a repository has a .commits folder or a tmp-code-review-latest.md file, when asked to fix, answer, or write a code review kept in Commits, or to show the user a branch, commit, or their changes in Commits. Not for making Git commits.
---

# commits-app

Commits is a Git client, a desktop app and a VS Code extension, that keeps code reviews in the repository's `.commits/` folder. Nothing in that folder is ever committed.

## Act on a review

Use this when the user asks you to fix review comments, or when `tmp-code-review-latest.md` is in the repository root.

1. Read `.commits/AGENTS.md`. Commits writes it, so it matches the installed version; where it differs from this skill, it wins.
2. Pick the review: the one the user or the to-do file names, otherwise the open one for the current branch. If several fit, ask.
3. Fix each open thread in the working tree. Then resolve it yourself in the review file, with a reply that says what you changed. Do not leave this to the user.
4. Leave a thread open, with a reply that says why, when you did not fix it.
5. Before you report, read the file again and check that every thread you fixed is resolved and answered.

Never change the `verdict` or `reviewedFiles`: those are the reviewer's.

## Write a review

Use this when the user asks you to review a change and wants the result in Commits.

1. Fix the two commits. For a branch, `head` is `git rev-parse <branch>` and `base` is `git merge-base <target> <branch>`. Only committed changes can be reviewed.
2. Look in `.commits/reviews/` for an open review, one without `closed`, of the same branch or commits. Add to it when its `target.head` is the commit you reviewed. When the branch has moved on, stop and ask the user to start a follow-up review in Commits, which carries the open comments over.
3. Read the diff (`git diff <base> <head>`) and the code around it. Confirm each finding before you write it down.
4. Write one thread per finding, in the format of [references/review-format.md](references/review-format.md). Start each comment with what goes wrong, then the fix.
5. Leave the `verdict` at `inProgress`: the user gives it.

Write no file when you found nothing: a review exists only while it has a comment. Say so instead.

## Show something in Commits

When the `commits` command is installed, run it from the repository:

```text
commits . --show changes        their uncommitted changes
commits . --show conflicts      an unfinished merge or rebase
commits . --branch <name>       the tip of a branch
commits . --commit <sha>        one commit
```

A window that is already open is reused. Do this when the user asked to see something, not after every step. Without the command, name the branch or commit and let the user open it.
