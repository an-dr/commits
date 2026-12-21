import type { Disposable, WatcherPort } from "@an-dr/commits-core-protocol/host/port";

const fileChangeRegex =
  /(^\.git\/(config|index|HEAD|packed-refs|FETCH_HEAD|ORIG_HEAD|MERGE_HEAD|REBASE_HEAD|CHERRY_PICK_HEAD|REVERT_HEAD|BISECT_LOG|rebase-merge\/.*|rebase-apply\/.*|refs\/stash|refs\/heads\/.*|refs\/remotes\/.*|refs\/tags\/.*)$)|(^(?!\.git).*$)|(^\.git[^/]+$)/;

export class RepoFileWatcher {
  private repo: string | null = null;
  private readonly repoChangeCallback: () => void;
  private readonly watcher: WatcherPort;
  private subscription: Disposable | null = null;
  private refreshTimeout: NodeJS.Timeout | null = null;
  private muted: boolean = false;
  private resumeAt: number = 0;

  constructor(watcher: WatcherPort, repoChangeCallback: () => void) {
    this.watcher = watcher;
    this.repoChangeCallback = repoChangeCallback;
  }

  public start(repo: string) {
    if (this.subscription !== null) {
      this.stop();
    }

    this.repo = repo.replace(/\\/g, "/").replace(/\/+$/, "");
    this.subscription = this.watcher.watch(repo, (changedPath) => this.refresh(changedPath));
  }

  public stop() {
    if (this.refreshTimeout !== null) {
      clearTimeout(this.refreshTimeout);
      this.refreshTimeout = null;
    }
    if (this.subscription !== null) {
      this.subscription.dispose();
      this.subscription = null;
    }
  }

  public mute() {
    this.muted = true;
  }

  public unmute() {
    this.muted = false;
    this.resumeAt = new Date().getTime() + 1500;
  }

  private refresh(changedPath: string) {
    if (this.muted || this.repo === null) {
      return;
    }
    const relPath = relativeRepoPath(this.repo, changedPath);
    if (relPath === null) {
      return;
    }
    // Ignore transient Git lock files inside `.git/`; the final rename triggers the real update.
    if (relPath.startsWith(".git/") && relPath.endsWith(".lock")) {
      return;
    }
    if (!fileChangeRegex.test(relPath)) {
      return;
    }
    if (new Date().getTime() < this.resumeAt) {
      return;
    }

    if (this.refreshTimeout !== null) {
      clearTimeout(this.refreshTimeout);
    }
    this.refreshTimeout = setTimeout(() => {
      this.refreshTimeout = null;
      this.repoChangeCallback();
    }, 750);
  }
}

function relativeRepoPath(repo: string, changedPath: string): string | null {
  const normalized = changedPath.replace(/\\/g, "/");
  const prefix = `${repo}/`;
  if (normalized.startsWith(prefix)) {
    return normalized.slice(prefix.length);
  }
  if (normalized.toLowerCase().startsWith(prefix.toLowerCase())) {
    return normalized.slice(prefix.length);
  }
  return null;
}
