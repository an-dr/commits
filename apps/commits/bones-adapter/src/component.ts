import { BonesHostPort } from "./host/bones-host-port";
import { CommitsCore } from "./commits-core";
import { isOwnPanel } from "./panel";
import {
  decodePageMessage,
  decodePanelClosed,
  decodePanelFailed,
  decodePanelOpened,
} from "@commits/ipc/web";
import {
  decodeGitResult,
  decodeLaunchRequest,
  decodeUpgradeResult,
  decodeDesktopResult,
  decodeNativeResult,
  decodeWatchEvent,
} from "@commits/ipc/native";

const host = new BonesHostPort();
const core = new CommitsCore(host);

function init(): void {
  core.start();
}

function shutdown(): void {
  core.stop();
}

function onTick(_dt: number): void {}

function onMessage(
  topic: string,
  _sender: string,
  payload: Uint8Array,
): Uint8Array | undefined {
  try {
    if (topic === "web/page-message") {
      const message = decodePageMessage(payload);
      if (isOwnPanel(message)) {
        core.receivePageJson(message.json);
      }
    } else if (topic === "web/panel-opened") {
      const event = decodePanelOpened(payload);
      if (isOwnPanel(event)) {
        core.panelOpened();
      }
    } else if (topic === "web/panel-closed") {
      const event = decodePanelClosed(payload);
      if (isOwnPanel(event)) {
        core.panelClosed();
      }
    } else if (topic === "web/panel-failed") {
      const event = decodePanelFailed(payload);
      if (isOwnPanel(event)) {
        core.panelFailed(event.reason);
      }
    } else if (topic === "os/result" || topic === "repo-os/result") {
      // One handler for both endpoints: the result shape is identical and
      // requests are correlated by id, so which endpoint answered does not
      // change what the core does with the answer.
      core.receiveOsResult(decodeNativeResult(payload));
    } else if (topic === "git/completed") {
      core.receiveGitResult(decodeGitResult(payload));
    } else if (topic === "launch/request") {
      if (_sender === "launch") core.receiveLaunchRequest(decodeLaunchRequest(payload));
    } else if (topic === "install/result") {
      if (payload[4] === 6) {
        core.receiveDesktopResult(decodeDesktopResult(payload));
      } else {
        const result = decodeUpgradeResult(payload);
        core.receiveUpgradeResult(result);
        if (!result.ok) {
          core.receiveDesktopResult({ requestId: result.requestId, ok: false, error: result.error });
        }
      }
    } else if (topic === "os/prompt") {
      core.receivePrompt(new TextDecoder().decode(payload));
    } else if (topic === "repo/full-refresh" || topic === "repo/lightweight-refresh") {
      core.receiveWatchEvent(decodeWatchEvent(payload));
    }
  } catch (error) {
    host.log("warn", `ignored invalid ${topic}: ${String(error)}`);
  }
  return undefined;
}

// The ABI exports live in the `bones:extension/extension-api` interface
// rather than at world level, so the guest hands the host one namespace
// object instead of four bare functions.
export const extensionApi = { init, shutdown, onTick, onMessage };

