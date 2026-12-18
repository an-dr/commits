# Request

Working notes for the `feat/commits-improvements` branch. Delete this file when the work is done.

## 1. Transparent Agent status in the status pill

When Commits opens a repository whose `AGENTS.md` is not set up for `transparent-agent`:

- Add an AI status to the status pill that shows Transparent Agent is not initialised.
- On right-click, offer the actions that fit the repository's current state:
  - **Install** the transparent-agent instructions when they are missing.
  - **Update** them when they are present but outdated.
  - **Delete** them when they are present.

## 2. Discard changes in a submodule

In the Files panel, a changed submodule (for example `vendor/bones`, shown as modified, +1 −1) has a **Discard changes** button, but pressing it does not discard the change.

- Fix Discard for a submodule entry so it restores the submodule to the commit the parent repository records.
- If the submodule has uncommitted work of its own, say so before discarding it, or refuse with a clear message rather than failing silently.

## 3. Diff of untracked, added, and deleted files

- An untracked file (for example a new `AGENTS.md`, status **U**) shows "This file has no contents to show" in the diff panel. Show its contents as added lines instead.
- When a file is added or deleted, Split view shows an empty half for the side where the file does not exist. Show such a file in one full-width pane rather than an empty before or after half.

## 4. "Decided on its own" as a list

The "Decided on its own" section of the Transparent Agent panel shows the agent's decisions as paragraphs of prose.

- Show each decision as its own list item.
- Show when each decision was made, if the progress data records a time for it.

## 5. Scrolling plan that follows the current step

A plan in the Transparent Agent panel can be very long, and the panel shows every step.

- Limit the plan to a maximum number of visible steps, and scroll the rest.
- Add a "follow the current step" toggle button. While it is pressed, the list keeps the current step in view as the plan advances.
- When the user scrolls the plan by hand, release the toggle so the list stops following. Pressing it again scrolls back to the current step and resumes following.

## 6. "Done when" as a list

The Transparent Agent panel shows "Done when" as one run-on sentence. Show each condition as its own list item. This follows the format change in transparent-agent's `REQUEST.md`, section 3. Until that lands, keep showing a plain string as it is today.

## 7. Right-click menu on the status pill

Give each part of the status pill its own right-click menu:

- **Status:** a **Refresh** entry that reloads the repository's state.
- **AI:** the Transparent Agent actions that fit the repository's state: install (inject) the instructions, update them, remove them, and similar. This is the menu from section 1.

## 8. Next/previous change buttons do not move

In the diff panel, the counter shows the position (for example `7 / 10`), but pressing the next (down arrow) or previous (up arrow) button does not move to the next change.

- Find out why. It may have broken when inline (word-level) differences were added.
- Fix it so the buttons scroll to each change in turn and the counter follows.
