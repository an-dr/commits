import path from "node:path";

import { defineConfig } from "vitest/config";

const alias = [
  {
    find: /^@an-dr\/commits-core-protocol\//,
    replacement: path.resolve(__dirname, "../../packages/core-protocol/src") + "/"
  },
  {
    find: /^@an-dr\/commits-core-backend\//,
    replacement: path.resolve(__dirname, "../../packages/core-backend/src") + "/"
  },
  {
    find: /^@an-dr\/commits-core-review\//,
    replacement: path.resolve(__dirname, "../../packages/core-review/src") + "/"
  },
  {
    find: /^@an-dr\/commits-core-ui-widgets\//,
    replacement: path.resolve(__dirname, "../../packages/core-ui-widgets/src") + "/"
  },
  {
    find: /^@an-dr\/commits-core-ui-graph-view\//,
    replacement: path.resolve(__dirname, "../../packages/core-ui-graph-view/src") + "/"
  },
  {
    find: /^@an-dr\/commits-webview-shell\/assets\//,
    replacement: path.resolve(__dirname, "../../packages/webview-shell/assets") + "/"
  },
  {
    find: /^@an-dr\/commits-webview-shell\//,
    replacement: path.resolve(__dirname, "../../packages/webview-shell/src") + "/"
  },
  // The shared packages sit outside this folder, so their own imports would not
  // find this extension's node_modules on their own.
  { find: /^simple-git$/, replacement: path.resolve(__dirname, "node_modules/simple-git") },
  {
    find: /^highlight\.js\//,
    replacement: path.resolve(__dirname, "node_modules/highlight.js") + "/"
  },
  { find: /^@\//, replacement: path.resolve(__dirname, "src") + "/" },
  { find: /^@tests\//, replacement: path.resolve(__dirname, "tests") + "/" }
];

export default defineConfig({
  test: {
    projects: [
      {
        resolve: { alias },
        test: {
          name: "backend",
          include: ["tests/backend/**/*.test.ts"],
          setupFiles: ["tests/useCore.ts"],
          // These tests run real Git, dozens of processes each, and starting a
          // process is slow on Windows under load.
          testTimeout: 30_000,
          hookTimeout: 30_000
        }
      },
      {
        // Deliberately no vscode alias: this project proves the core runs with
        // the module genuinely absent, not merely mocked.
        resolve: { alias },
        test: {
          name: "core",
          include: ["tests/core/**/*.test.ts"],
          setupFiles: ["tests/useCore.ts"]
        }
      },
      {
        resolve: {
          alias: [
            ...alias,
            {
              find: "vscode",
              replacement: path.resolve(__dirname, "tests/extension/__mocks__/vscode.ts")
            }
          ]
        },
        test: {
          name: "extension",
          include: ["tests/extension/**/*.test.ts"],
          setupFiles: ["tests/useCore.ts"],
          // Some of these run real Git too, as the backend tests do.
          testTimeout: 30_000,
          hookTimeout: 30_000
        }
      },
      {
        resolve: {
          alias: [
            ...alias,
            {
              find: "vscode",
              replacement: path.resolve(__dirname, "tests/webview/__mocks__/vscode.ts")
            }
          ]
        },
        test: {
          name: "webview",
          environment: "jsdom",
          include: ["tests/webview/**/*.test.ts"],
          setupFiles: ["tests/webview/setup.ts"]
        }
      }
    ]
  }
});
