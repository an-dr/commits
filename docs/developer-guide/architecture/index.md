# Architecture

How Commits is put together, and why. Read the first three pages in order.

1. [Structure](structure.md): the two products, their parts, and where each part lives.
2. [Concepts](concepts.md): the rules that hold in every part, and the words with a special meaning.
3. [Runtime](runtime.md): what happens, step by step, when the app loads history, runs a Git action, or notices a changed file.

[Architecture decisions](adr/) record why the lasting choices were made. Read one when a page links to it, or before you change what it decided.

The folder holds the decisions that apply today. Superseded, cancelled, and rejected ones are in its `archived/` folder, each with its successor or the reason. The archived `ADR-VSC` series comes from the time the VS Code extension had a repository of its own.
