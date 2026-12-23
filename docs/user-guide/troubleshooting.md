# Troubleshooting

## The window is blank or black

If the window opens without the graph, check the startup dialog and `commits.log`. The log is in `~/.commits/app` for an installed app, in `dist/app` for a local build, and beside `commits-app` for an extracted release. The previous run's log is kept as `commits.prev.log`. For a local Windows build:

```powershell
Get-Content .\dist\app\commits.log
```

Relaunch on an idle machine; if the problem repeats, [open an issue](https://github.com/an-dr/commits/issues) with your operating system, app version, reproduction steps, and the relevant log lines. Remove private paths and credentials before sharing a log.

## A repository does not open

Pass a Git repository, or a directory containing repositories, to the app. Relative paths are resolved from the terminal's current directory. If the path is missing or not usable, the repository chooser reports the reason. Started without a path, the app opens the last repository again; when there is none, it opens the chooser with the recent ones.

## A repository is missing from the list

**Desktop app.** The search goes four folder levels below the folder you opened. It skips hidden folders, `node_modules`, `target`, `dist`, `out`, and `build`, and ends at 200 repositories. Open the repository itself or a folder closer to it, or list it in a [repository source](reference/repository-sources.md).

**VS Code.** Only the workspace folder itself is checked at first. Raise `commits.vsc.maxDepthOfRepoSearch` to the number of folder levels between the workspace folder and the repository. The search stops at the first repository on a path, so for one inside another repository use **Commits: Add Git Repository…**.

## Loading takes long, or ends with "Git command timed out."

Commits stops a Git command that takes too long: after 60 seconds for most reads, and 5 minutes for those that may download files. The usual causes are a slow network drive and a very large repository. In the desktop app, `commits.log` names each command, its folder, and how long it took; a stopped one is an error line. Run the same command in a terminal to see whether Git itself is slow there. The limits cannot be changed.

## Some commits have no size in the Diff column

In a partial clone, such as one made with `git clone --filter=blob:none`, Git keeps only the files it needed so far. Commits does not download the rest on its own to count changed lines, so a commit with missing files shows empty bars instead of a size. Point at them and press the download icon to get the files of the commits in sight and one screen below; the rows it covers are tinted. If the download fails, the bars stay empty and their tooltip says so; a press tries again. Opening a commit gets its size too. To have the sizes of all commits at once, download the files of the whole history with `git fetch --refetch --no-filter` and open the repository again.

## A local build fails

Check that submodules were initialized with `git submodule update --init --recursive`. On Windows, make sure Rust, Node.js, CMake, Ninja, the Visual Studio C++ tools, and WebView2 are installed; the [build guide](../../CONTRIBUTING.md#build-from-source) lists the setup. On Linux, the [Docker build](../developer-guide/contributing/ci.md#running-a-build-locally) uses CI's pinned toolchain and native libraries.

### Check the Windows toolchain

From a new PowerShell session, each command should print a path (or a version for Node):

```powershell
(Get-Command cargo).Source
(Get-Command cmake).Source
(Get-Command ninja).Source
node --version
& "${env:ProgramFiles(x86)}\Microsoft Visual Studio\Installer\vswhere.exe" `
  -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
```

The Visual Studio check confirms that the C++ compiler and linker are installed. A missing `cargo` usually means Rust is absent or the shell has not been reopened since installation; a missing `link.exe` points to the Visual Studio C++ workload. Node.js must be 22.12 or later for the test toolchain: `npm install` may only warn on an older version, while `npm test` then fails. The [CI image](../../ci/Dockerfile) uses Node 22.23.2 for builds across all targets.

WebView2 is needed to display the app on Windows. To check its installation:

```powershell
(Get-ItemProperty "HKLM:\SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}").pv
```

### Clear an old nested submodule

Clones made before the bones 1.0 pin can retain a nested `agents` submodule that is no longer part of the checkout. If `git submodule update` reports `unable to rmdir agents: Directory not empty`, run these commands from the repository root:

```powershell
Remove-Item -Recurse -Force vendor\bones\agents -ErrorAction SilentlyContinue
Remove-Item -Recurse -Force .git\modules\vendor\bones\modules\agents -ErrorAction SilentlyContinue
git -C vendor\bones config --remove-section submodule.agents
```

The last command may report `no such section` when there is nothing left to clear.
