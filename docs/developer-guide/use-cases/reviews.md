# Review use cases

Code reviews are built into Commits. A review covers the changes between two fixed commits, its base and its head, and is stored only in the local clone.

## Creating a review

### UC-REV-02: Review the changes of a branch

- **Actor**: Reviewer.
- **Goal**: check a branch before it is merged.
- **Flow**: right-click a branch → Start Review… → confirm the suggested base (where the branch started) and the diff kind (merge or full).
- **Success**: the Review view opens on the branch's changes against the base, at the branch's current head commit.

### UC-REV-03: Review one commit or the changes between any two commits

- **Actor**: Reviewer.
- **Goal**: check a single commit, a release range, or the difference between two unrelated commits.
- **Flow**: right-click a commit → Review This Commit; or select two commits and right-click one of them → Review Changes Between Selected Commits.
- **Success**: the Review view opens on exactly that commit's changes, or on the changes between the two commits.

## Doing the review

### UC-REV-04: Comment on changed lines

- **Actor**: Reviewer.
- **Goal**: tell the author what to change, at the lines concerned.
- **Flow**: open a changed file in the Review view → pick a line or a range of lines → write a comment; reply to, edit, resolve or delete threads.
- **Success**: the thread shows under the lines in the diff and in the Comments list, and is still there after the app restarts. A review is stored with its first comment and deleted with its last, so a review never exists without a comment.

### UC-REV-05: Comment on code the change did not touch

- **Actor**: Reviewer.
- **Goal**: point out code that has to change as well, though the change left it alone.
- **Flow**: expand a changed file to the whole file, or switch the file list to All files and open an unchanged file → comment on any line.
- **Success**: the comment is marked "outside diff", and its file stays listed with the changed files under "Also needs changes".

### UC-REV-06: Track progress through the files

- **Actor**: Reviewer.
- **Goal**: know which files are still to read in a large change.
- **Flow**: tick "reviewed" on each file once read.
- **Success**: the review shows how many files are reviewed; reviewed files can be hidden.

### UC-REV-07: Give a verdict and hand the comments over

- **Actor**: Reviewer.
- **Goal**: tell the author the outcome and give them, or an agent, the list of what to fix.
- **Flow**: set the verdict (in progress, changes requested, approved) → Export → Markdown, or the agent to-do file.
- **Success**: the verdict shows wherever the review is marked; the exported file lists the open comments with file and line.

## Coming back to reviews

### UC-REV-08: See which branches and commits have reviews

- **Actor**: Reviewer or Author, looking at the graph.
- **Goal**: know what is under review, and in what state, without opening each review.
- **Flow**: look at the status pill in the main bar or in the sidebar of the VS Code extension, the branch panel, and the graph; hover a review chip.
- **Success**: the pill shows the number of unresolved comments in amber, a grey icon when there are none, and nothing in a repository without reviews; a chip next to a reviewed branch, and on the head commit of every open review, shows its verdict and open comment count; a chip marks a range or a single commit by its symbol; hovering a chip highlights the commits the review covers and offers to open it. Closed reviews leave no mark.

### UC-REV-09: Continue an existing review

- **Actor**: Reviewer.
- **Goal**: pick up a review where it was left.
- **Flow**: click a review chip, or the reviews part of the status pill in the main bar → pick from the open reviews, those with unresolved comments first. Reviews in the header of an open review shows the same menu. Its last entry opens a window with all reviews, closed ones too; closing that window returns to what was open. From the sidebar of the VS Code extension, the review or the window opens in the Commits tab.
- **Success**: the review opens in place of the graph exactly as it was left: comments, reviewed files, verdict. Back returns to the graph. Looking at another window or editor tab in between loses nothing, not even a half-typed comment.

### UC-REV-10: Follow up after the branch received new commits

- **Actor**: Reviewer.
- **Goal**: see which comments still matter after the author changed the branch, also after a rebase or force-push.
- **Flow**: the chip shows the review as outdated → right-click the branch → Start Follow-up Review….
- **Success**: a new review opens at the branch's new head, linked to the previous one. Each open comment is sorted: still applies (carried over, at its lines' new position), code changed (old and new text side by side, to resolve, keep or drop), file gone (drop or keep as a note). The previous review stays unchanged and readable.

### UC-REV-11: Close or delete a review

- **Actor**: Reviewer.
- **Goal**: keep only the reviews that still need attention in view.
- **Flow**: in the window with all reviews, close a review, or press its delete button and then Confirm, which the button turns into until it loses the focus. A review whose branch was merged or deleted is closed automatically.
- **Success**: a closed review leaves the graph and stays under Closed; a deleted one is gone.

## Out of scope

Syncing reviews between machines, several reviewers on one review, posting to GitHub or GitLab, Jira export, sharing reviews with the an-dr-code-review extension, a second OS window in the desktop app.
