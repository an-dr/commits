# Files and moving to another computer

Where Commits keeps what belongs to you, and what to copy to keep it.

## Desktop app

`~` is `%USERPROFILE%` on Windows. An extracted release that is not installed keeps the `state` folder and the logs beside `commits-app` instead of in `~/.commits/app`.

| What                              | Where                                                                                           | To move it                                                                  |
| --------------------------------- | ----------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| Settings, shown columns included  | `~/.commits/settings.json`                                                                      | Copy the file                                                               |
| Your repository lists             | `~/.commits/sources/`                                                                           | Copy the folder; check the paths in it                                      |
| Recent and last repository        | `commits-state.json` in `~/.commits/app/state/`                                                 | Copy it while the app is closed; it helps only where the paths are the same |
| Reviews                           | `.commits/` in each repository                                                                  | Copy the folder. **It is never committed, so a new clone does not have it** |
| Panel sizes and selected branches | The web view's own storage; on Windows, a folder beside `commits-app.exe` in the version folder | Set them again                                                              |
| GitHub sign-in                    | The system's keychain                                                                           | Sign in again                                                               |

On Windows, panel sizes probably start afresh after an update too, because each version has its own folder (BUG-017 in [Technical debt](../developer-guide/techdebt.md)).

## VS Code extension

Settings are VS Code's own, so its Settings Sync carries them. Reviews are in `.commits/` in each repository, as above. The repository list and the last repository belong to the workspace and are found again.
