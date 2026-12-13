import * as fs from "node:fs";

import { getPathFromStr } from "@an-dr/commits-core-backend/utils/path";
import type { KeyValueStore, StoragePort } from "@an-dr/commits-core-protocol/host/port";
import { Avatar, AvatarCache, GitRepoSet } from "@an-dr/commits-core-protocol/types";

import { getVersionedStateKey } from "@/constant/const";

const AVATAR_STORAGE_FOLDER = "/avatars";
const AVATAR_CACHE = "avatarCache";
const LEGACY_LAST_ACTIVE_REPO = "lastActiveRepo";
const LEGACY_REPO_STATES = "repoStates";
const LAST_ACTIVE_REPO = getVersionedStateKey(LEGACY_LAST_ACTIVE_REPO);
const REPO_STATES = getVersionedStateKey(LEGACY_REPO_STATES);

export class ExtensionState {
  private globalState: KeyValueStore;
  private workspaceState: KeyValueStore;
  private globalStoragePath: string;
  private avatarStorageAvailable: boolean = false;

  constructor(storage: StoragePort) {
    this.globalState = storage.global;
    this.workspaceState = storage.workspace;

    this.globalStoragePath = getPathFromStr(storage.globalStoragePath);
    fs.stat(this.globalStoragePath + AVATAR_STORAGE_FOLDER, (err) => {
      if (!err) {
        this.avatarStorageAvailable = true;
      } else {
        fs.mkdir(this.globalStoragePath, () => {
          fs.mkdir(this.globalStoragePath + AVATAR_STORAGE_FOLDER, (mkdirErr) => {
            if (!mkdirErr) {
              this.avatarStorageAvailable = true;
            }
          });
        });
      }
    });
  }

  /* Discovered Repos */
  public getRepos() {
    return this.workspaceState.get<GitRepoSet>(REPO_STATES, {});
  }
  public saveRepos(gitRepoSet: GitRepoSet) {
    this.workspaceState.update(REPO_STATES, gitRepoSet);
  }

  /* Last Active Repo */
  public getLastActiveRepo() {
    return this.workspaceState.get<string | null>(LAST_ACTIVE_REPO, null);
  }
  public setLastActiveRepo(repo: string | null) {
    this.workspaceState.update(LAST_ACTIVE_REPO, repo);
  }

  /* Avatars */
  public isAvatarStorageAvailable() {
    return this.avatarStorageAvailable;
  }
  public getAvatarStoragePath() {
    return this.globalStoragePath + AVATAR_STORAGE_FOLDER;
  }
  public getAvatarCache() {
    return this.globalState.get<AvatarCache>(AVATAR_CACHE, {});
  }
  public saveAvatar(email: string, avatar: Avatar) {
    let avatars = this.getAvatarCache();
    avatars[email] = avatar;
    this.globalState.update(AVATAR_CACHE, avatars);
  }
  public removeAvatarFromCache(email: string) {
    let avatars = this.getAvatarCache();
    delete avatars[email];
    this.globalState.update(AVATAR_CACHE, avatars);
  }
  public clearAvatarCache() {
    this.globalState.update(AVATAR_CACHE, {});
    fs.readdir(this.globalStoragePath + AVATAR_STORAGE_FOLDER, (err, files) => {
      if (err) {
        return;
      }
      for (let i = 0; i < files.length; i++) {
        fs.unlink(this.globalStoragePath + AVATAR_STORAGE_FOLDER + "/" + files[i], () => {});
      }
    });
  }
}
