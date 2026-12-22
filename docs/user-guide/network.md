# Network and privacy

What Commits sends, to whom, and how to stop it. It has no telemetry, and it calls no AI service.

## Without your action

| When                                               | Goes to                                           | What is sent                                  | How to stop it                                                                                         |
| -------------------------------------------------- | ------------------------------------------------- | --------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| The desktop app starts                             | GitHub, or the address in `app.updateManifestUrl` | A request for the newest version              | No setting turns it off. Point `app.updateManifestUrl` at your own HTTPS address, or block the request |
| A repository was loaded                            | The repository's remote, through Git              | A request for its tag list                    | No setting turns it off                                                                                |
| Author pictures, desktop app                       | Gravatar                                          | A hash of the author's email address          | `commits.fetchAvatars`                                                                                 |
| Author pictures, extension, remote on `github.com` | GitHub, then Gravatar when GitHub has none        | Repository name and commit id, then the hash  | `commits.fetchAvatars`                                                                                 |
| Author pictures, extension, remote on `gitlab.com` | GitLab, then Gravatar when GitLab has none        | **The author's email address**, then the hash | `commits.fetchAvatars`                                                                                 |
| Author pictures, extension, any other remote       | Gravatar                                          | The hash                                      | `commits.fetchAvatars`                                                                                 |

Set `commits.fetchAvatars` to `false` to stop the pictures; Commits then draws patterns instead. The extension recognises only remotes that start with `https://github.com/` or `https://gitlab.com/`; self-hosted servers and SSH addresses count as any other remote. An email hash is not secret: someone who already knows an address can recognise it.

The hosts are `api.github.com`, `gitlab.com`, and `secure.gravatar.com`; pictures GitHub and GitLab name may come from other addresses. The update check uses `github.com`.

## When you ask for it

| When                                                             | Goes to                              | What is sent                                                        |
| ---------------------------------------------------------------- | ------------------------------------ | ------------------------------------------------------------------- |
| Fetch, pull, push, and other remote actions                      | The repository's remote, through Git | What Git sends                                                      |
| You open a commit in a partial clone, or press the download icon | The repository's remote, through Git | A request for the missing files                                     |
| You sign in to GitHub in the desktop app                         | GitHub                               | GitHub's device sign-in; the token is kept in the system's keychain |
| You clone the Commits source from the app's menu                 | GitHub                               | A Git clone request                                                 |
