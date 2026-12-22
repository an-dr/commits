# AI use cases

Commits teaches AI coding tools how to work with it, and shows what an agent is doing in a repository. The tools are Claude Code, Codex, GitHub Copilot CLI, DeepSeek Harness, and Antigravity, on Windows and Linux.

## Setting up

### UC-AI-01: Teach my AI tools to work with Commits

- **Actor**: Developer.
- **Goal**: have every agent on the machine know how to handle a code review kept in Commits, and how to report its progress there.
- **Flow**: install Commits from its menu, Help → Install…; the window has the AI tools found on the machine already ticked → untick those that should not get the skills → Install. In an installed Commits, the same window is Help → Installation….
- **Success**: Commits is installed, each ticked tool has the skills, the instructions file it always loads asks it to report its progress, and the window says so. A skill that could not be installed is named with the reason, and the app is installed all the same. The window shows the folder Commits is installed in, which a click opens. It says of each tool whether its skills are installed, also when something else put the same skill there, outdated, edited, another version from elsewhere, or not there because a different skill has the name.

### UC-AI-02: Teach the agents of one workspace, leaving the machine alone

- **Actor**: Developer, in VS Code.
- **Goal**: let any agent that opens the workspace use the skills, where changing the home folder is not wanted.
- **Flow**: Command Palette → Commits: Add AI Support to Workspace...
- **Success**: the skills are in the workspace's `.ai/skills/`, and its `AGENTS.md` lists each with when to use it and asks for progress reports. Nothing outside the workspace changed.

## Keeping it current

### UC-AI-03: Update the skills

- **Actor**: Developer.
- **Goal**: have the agents follow the installed version of Commits after an update.
- **Flow**: update Commits; the skills it installed are updated when the new version first starts. In a workspace, run the workspace command again.
- **Success**: every skill matches the app, and a renamed one is there only under its new name. A skill the developer edited is kept, and Help → Installation… points it out and offers to replace it.

### UC-AI-04: Find out why an agent does not use a skill

- **Actor**: Developer.
- **Goal**: learn what is broken without knowing where each tool keeps its files.
- **Flow**: Help → Installation… → Check for problems.
- **Success**: a list of broken links, names used twice, invalid skills, and temporary `AGENTS.md` sections left behind, except that of an agent that is working, each with its path and what fixes it.

### UC-AI-05: Remove the skills

- **Actor**: Developer.
- **Goal**: undo the setup.
- **Flow**: Help → Installation… → untick the tools → Apply. In VS Code, Commits: Remove AI Support from Workspace...
- **Success**: everything Commits added is gone, and everything the developer added is still there.

## Working with an agent

### UC-AI-06: See that an agent is working, and whether it waits for me

- **Actor**: Developer.
- **Goal**: follow running work without reading the agent's chat.
- **Flow**: open the repository in Commits or VS Code while an agent that follows the [Transparent Agent standard](../../../vendor/transparent-agent/README.md) works in it; click the status to open the progress view: the task and when it is done, both in full, the questions, what is done, what happens now, what comes next, and what the agent decided. Back returns to the graph.
- **Success**: a star in the status pill of the main bar shows how far the plan is: blue while the agent works, amber when it has a question or a problem, faded when it went silent or finished. When no work is running, the star reflects whether Commits AI instructions are present and current in the repository's `AGENTS.md`, with right-click actions to install, update, or remove them. The sidebar of the VS Code extension has the same pill, where a click on the star opens the progress view in the Commits tab, and the status bar of VS Code also names the agent and the current part. The progress view follows the work while it is open.

### UC-AI-07: Have an agent fix the comments of a review

- **Actor**: Author.
- **Goal**: get every comment answered without copying any of them into a chat.
- **Flow**: ask the agent to fix the review, with or without exporting it as an agent to-do first.
- **Success**: in the review, each comment the agent fixed is resolved with a reply that says what changed, and each one it did not fix is open with the reason. The verdict is untouched.

### UC-AI-08: Have an agent review a change

- **Actor**: Reviewer.
- **Goal**: get a first pass over a change, and decide on each finding in Commits.
- **Flow**: ask an agent that has the Commits skill to review a branch or a commit → open the review in Commits.
- **Success**: the agent's findings are comments on the lines they are about, under the agent's name. The verdict is still the reviewer's to give.

## Exclusions

Gemini CLI and opencode, `GEMINI.md`, calling a language model from Commits, marking AI-written commits in the history, macOS, and any change the VS Code extension would make outside the workspace.
