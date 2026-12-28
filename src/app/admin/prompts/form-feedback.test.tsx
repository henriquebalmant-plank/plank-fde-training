import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, test, vi } from "vitest";

import { SplitForm } from "./split-form";
import { VersionForm } from "./version-form";

vi.mock("./actions", () => ({ saveSplit: vi.fn(), createVersion: vi.fn() }));

// Static rendering never submits a form, so the test sets the state itself.
const { useActionState } = vi.hoisted(() => ({ useActionState: vi.fn() }));
vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  useActionState,
}));

beforeEach(() => {
  useActionState.mockReset();
  // The first view: the state is the one the form starts with.
  useActionState.mockImplementation((_action, initial) => [initial, vi.fn()]);
});

/** Makes the form see this state instead of its initial one. */
const returns = (state: object) =>
  useActionState.mockReturnValue([state, vi.fn()]);

const splitForm = () => renderToStaticMarkup(<SplitForm versions={[]} />);
const versionForm = () =>
  renderToStaticMarkup(<VersionForm newest="The newest text." />);

/** A status element that says exactly this. */
const status = (text: string) =>
  new RegExp(`<([a-z]+)[^>]*role="status"[^>]*>${text}</\\1>`);

describe("form feedback", () => {
  test("says the split was saved", () => {
    returns({});

    expect(splitForm()).toMatch(status("Split saved\\."));
  });

  test("says a version was added", () => {
    returns({});

    expect(versionForm()).toMatch(status("Version added\\."));
  });

  test("says nothing on the first view or after an error", () => {
    expect(splitForm()).not.toContain("Split saved.");
    expect(versionForm()).not.toContain("Version added.");

    returns({ error: "It was not saved." });
    expect(splitForm()).not.toContain("Split saved.");
    expect(versionForm()).not.toContain("Version added.");

    returns({ errors: { note: ["Say what changed."] } });
    expect(versionForm()).not.toContain("Version added.");
  });
});
