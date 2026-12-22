# Desktop integration

An installed Commits can register itself with the operating system, so it appears in the application list and can open a folder straight from the file manager. Registration is always the user's choice in the [Install window](#the-install-window) and never a side effect of starting the app or of an update. Unregistering removes every trace of it from the operating system and leaves the files where they are, so an unregistered install is simply a portable app that happens to live in `~/.commits/app`.

There is no setting for this. Registration is a fact about the machine, not a preference the app reads, and `settings.json` is shared with every portable copy that should never register anything.

## What registration writes

Only the installed entry point is ever registered: `~/.commits/app/commits.exe` on Windows and `~/.commits/app/commits` on Linux. It is the one path that survives updates (see [`updating.md`](updating.md)), so a registration made once keeps working across every later version. A portable copy is never registered.

| Operating system | Registration                                                                                              |
| ---------------- | --------------------------------------------------------------------------------------------------------- |
| Windows          | "Open in Commits" on a folder and on a folder's background, a Start Menu shortcut, and a desktop shortcut |
| Linux            | An application-list entry that is also the "Open With" choice for folders, and its icon                   |

On Windows the folder actions are classic shell verbs under `HKEY_CURRENT_USER`, so no administrator rights are needed; Windows 11 lists them under "Show more options". On Linux the application-list entry declares folders as a type it opens, which is how GNOME Files (Ubuntu, Pop!_OS 22.04) and COSMIC Files (Pop!_OS 24.04) offer it under "Open With". The exact keys and files are listed in [bones’ registration code](../../vendor/bones/crates/bones-kernel/bones-module-install/src/registration/locations.rs), which does the work.

Most application lists pick up a new or removed registration immediately. A file manager's "Open With" list is read when the file manager starts, so one that was already running when Commits was registered offers it only after it is restarted; on COSMIC this includes `cosmic-files-applet`, which serves the desktop's own context menu.

Opening a folder this way starts Commits with the folder as its argument, exactly as `commits <folder>` does from a terminal: the repositories at or below it are opened.

## The Install window

The Help menu has one entry for everything an installation consists of. It opens a window:

| This run               | Entry         | Button  | Does                                                                                                                                                                                             |
| ---------------------- | ------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Not the installed copy | Install…      | Install | Installs this build, as described in [`updating.md`](updating.md), then registers the installed entry point and installs the [AI skills](../developer-guide/use-cases/ai.md) in the ticked tools |
| Installed              | Installation… | Apply   | Registers or unregisters the entry point, and adds, updates, or removes AI skills, to match the ticks                                                                                            |

"Add to the application list and the folder menu" is the registration. It is ticked for a new installation. Unticking it in an installed app removes the registration and deletes no file. Installing without the tick leaves an existing registration as it is.

A registration with only some of its parts present — a deleted shortcut, a removed icon — counts as not registered, so ticking the box and pressing Apply is also how a damaged registration is repaired.

The parts do not wait for each other. When an install succeeds but its registration or a skill fails, the install is kept and the window names what failed; the installed app's window retries it. [`scripts/install.ps1`](../../scripts/install.ps1) installs files only: it never registers and installs no skills.

## The wire

Registration uses Bones’ `desktop/request` and `desktop/result` topics, with correlated request ids: action 0 registers, 1 unregisters and 2 queries registration. Update and install actions use the separate `upgrader/request` and `upgrader/result` vocabulary. The app registers after installation succeeds, keeping installed files if registration fails.
