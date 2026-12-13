# Shortcuts for the repository's npm scripts and cargo xtask commands.
# package.json and xtask remain the source of truth; each recipe only calls them.
# Run `just` to list the recipes.

set windows-shell := ["powershell.exe", "-NoLogo", "-NoProfile", "-Command"]

launcher := if os() == "windows" { "dist/app/commits.exe" } else { "./dist/app/commits" }
powershell := if os() == "windows" { "powershell.exe" } else { "pwsh" }

[private]
default:
    @just --list --unsorted

# Install npm dependencies; run once after cloning and after pulling dependency changes
[group('start here')]
setup:
    npm install

# Check that the build tools are installed
[group('start here')]
doctor:
    cargo xtask doctor

# Build the app into dist/app and install it to ~/.commits/app
[group('app')]
install: dist
    {{ powershell }} -NoProfile -ExecutionPolicy Bypass -File scripts/install.ps1 -SkipBuild

# Build the app into dist/app and start it without installing
[group('app')]
run: dist
    {{ launcher }}

# Build the app into dist/app; part rebuilds only host or web
[group('app')]
dist part="":
    {{ if part == "" { "cargo xtask dist" } else { "cargo xtask dist --part " + part } }}

# Type-check the TypeScript sources
[group('develop')]
check:
    npm run check

# Run the TypeScript tests
[group('develop')]
test:
    npm test

# Run the Rust tests
[group('develop')]
test-rust:
    cargo xtask test

# Run the VS Code extension's checks and tests
[group('vscode')]
test-vscode:
    cargo xtask test --part vscode

# Package the VS Code extension into dist/vscode
[group('vscode')]
dist-vscode:
    cargo xtask dist --part vscode

# Package the VS Code extension and install it into VS Code
[group('vscode')]
install-vscode:
    cargo xtask install-vscode

# Build, type-check, and run every test before a pull request
[group('develop')]
verify:
    npm run verify

# Remove build outputs
[group('develop')]
clean:
    npm run clean
