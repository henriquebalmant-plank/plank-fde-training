import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, test, vi } from "vitest";

import { RecordingQuestion } from "./recording-question";

// Static rendering never submits a form, so the test sets the state itself.
const { useActionState } = vi.hoisted(() => ({ useActionState: vi.fn() }));
vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  useActionState,
}));

beforeEach(() => {
  useActionState.mockReset();
});

test("asks for a question of at most 500 characters", () => {
  useActionState.mockReturnValue([undefined, vi.fn()]);

  const html = renderToStaticMarkup(<RecordingQuestion ask={vi.fn()} />);

  expect(html).toContain('name="question"');
  expect(html).toContain('maxLength="500"');
  expect(html).toContain("Ask</button>");
  expect(html).not.toContain("<strong");
});

test("shows the last question with its answer", () => {
  useActionState.mockReturnValue([
    { question: "When was the roll changed?", answer: "At 0:12." },
    vi.fn(),
  ]);

  const html = renderToStaticMarkup(<RecordingQuestion ask={vi.fn()} />);

  expect(html).toContain("When was the roll changed?</strong>");
  expect(html).toContain("At 0:12.");
});
