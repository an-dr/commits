import { describe, expect, it, vi } from "vitest";
import { healthState } from "./health-status";
import { VERDICTS, type HealthFacts, type RepositoryHealth } from "./standalone-types";

const facts: HealthFacts = {
  exists: true, isRepo: true, conflicted: 2, operation: null, ahead: 3, behind: 4, changes: 5,
  detached: false, hasCommits: true, hasUpstream: true, hasRemote: true,
};
const show = (id: string, onOpen = () => {}) =>
  healthState({ facts, verdict: VERDICTS.find((verdict) => verdict.id === id)! } as RepositoryHealth, onOpen);

describe("the repository part of the status pill", () => {
  it("counts what the state is about, and nothing else", () => {
    const counts = Object.fromEntries(VERDICTS.map(({ id }) => [id, show(id).count]).filter(([, count]) => count !== 0));
    expect(counts).toEqual({ conflicted: 2, behind: 4, dirty: 5, ahead: 3 });
  });

  it("gives every state its own icon, except the two without a repository", () => {
    expect(new Set(VERDICTS.map(({ id }) => show(id).icon)).size).toBe(VERDICTS.length - 1);
  });

  it("goes somewhere only when there is somewhere to go", () => {
    const onOpen = vi.fn();
    show("dirty", onOpen).onOpen!();
    expect(onOpen).toHaveBeenCalledOnce();
    for (const id of ["missing", "not-a-repo", "clean"]) expect(show(id).onOpen, id).toBeUndefined();
  });
});
