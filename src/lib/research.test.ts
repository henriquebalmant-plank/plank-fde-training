import { describe, expect, test, vi } from "vitest";

import type { PolicySource } from "./policy-files";
import type { Completion, Provider, Usage } from "./providers";
import { label, research, type ResearchEvents } from "./research";

const policies: PolicySource = {
  async list() {
    return [
      { slug: "refunds", title: "Refunds", summary: "Refund rules." },
      { slug: "travel", title: "Travel", summary: "Trip rules." },
    ];
  },
  async read(slug) {
    const bodies: Record<string, string> = {
      refunds: "Up to $200 per refund without approval.",
      travel: "Book economy.",
    };
    return slug in bodies
      ? {
          title: slug === "refunds" ? "Refunds" : "Travel",
          body: bodies[slug],
        }
      : undefined;
  },
};

const usage: Usage = { inputTokens: 10, outputTokens: 5 };

/**
 * A provider whose reply depends on the call: plan replies in order, one
 * extraction per source, then the answer in chunks. Records every request.
 */
function scripted(plans: string[]) {
  const requests: Completion[] = [];
  const provider: Provider = {
    name: "anthropic",
    models: [
      {
        id: "claude-haiku-5-5",
        inputPrice: 0.1,
        outputPrice: 0.5,
        cacheRead: 0.1,
      },
      {
        id: "claude-sonnet-5-5",
        inputPrice: 2,
        outputPrice: 10,
        cacheRead: 0.1,
      },
    ],
    async stream(completion, events) {
      requests.push(completion);
      const prompt = completion.messages[0].content;
      let reply: string[];
      if (completion.system.startsWith("You plan")) {
        reply = [plans.shift() ?? "no plan left"];
      } else if (completion.system.startsWith("You extract")) {
        const n = /Source \[(\d+)\]/.exec(prompt)![1];
        reply = [`- A fact from source ${n} [${n}]`];
      } else {
        reply = ["Agents refund up to ", "$200 without approval [1]."];
      }
      for (const chunk of reply) events.text(chunk);
      return usage;
    },
  };
  return { provider, requests };
}

function recorder() {
  const steps: string[] = [];
  const texts: string[] = [];
  const spend: string[] = [];
  const on: ResearchEvents = {
    step: (m) => steps.push(m),
    text: (t) => texts.push(t),
    spend: (model, u) => {
      expect(u).toEqual(usage);
      spend.push(model);
    },
  };
  return { on, steps, texts, spend };
}

const question = "How much can a support agent refund without approval?";

describe("research", () => {
  test("plans on the small model, extracts and writes on the large one, citing numbered sources", async () => {
    const { provider, requests } = scripted([
      '{"policies": ["refunds", "travel"], "searches": ["refund law"]}',
    ]);
    const { on, steps, texts, spend } = recorder();
    const fetchMock = vi.fn<typeof fetch>();

    const answer = await research(question, provider, on, {
      policies,
      fetch: fetchMock,
    });

    expect(steps).toEqual([
      "Planning with claude-haiku-5-5",
      "Reading 2 policies",
      "Extracting facts from 2 sources with claude-sonnet-5-5",
      "Writing the answer with claude-sonnet-5-5",
    ]);
    expect(spend).toEqual([
      "claude-haiku-5-5",
      "claude-sonnet-5-5",
      "claude-sonnet-5-5",
      "claude-sonnet-5-5",
    ]);
    expect(requests.map((r) => r.model)).toEqual(spend);
    // No Brave key: the planned search is ignored, not sent.
    expect(fetchMock).not.toHaveBeenCalled();

    // The planner sees every policy; each extraction gets its own numbered source.
    expect(requests[0].messages[0].content).toContain(
      "- refunds: Refunds. Refund rules.",
    );
    const extractions = requests.slice(1, 3).map((r) => r.messages[0].content);
    expect(extractions[0]).toContain(
      "Source [1]: Refunds policy (content/knowledge/policies/refunds.md)",
    );
    expect(extractions[0]).toContain("Up to $200 per refund");
    expect(extractions[1]).toContain(
      "Source [2]: Travel policy (content/knowledge/policies/travel.md)",
    );
    // The writer gets the notes under the same numbers.
    expect(requests[3].messages[0].content).toContain(
      "Source [1]: Refunds policy (content/knowledge/policies/refunds.md)\n- A fact from source 1 [1]",
    );

    expect(answer).toBe(
      "Agents refund up to $200 without approval [1].\n\nSources:\n" +
        "[1] Refunds policy: content/knowledge/policies/refunds.md\n" +
        "[2] Travel policy: content/knowledge/policies/travel.md\n",
    );
    expect(texts.join("")).toBe(answer);
  });

  test("retries the plan once with the validation error", async () => {
    const { provider, requests } = scripted([
      "Sure! Here is the plan.",
      '{"policies": ["refundz"], "searches": []}',
      '{"policies": ["refunds"], "searches": []}',
    ]);
    const { on, spend } = recorder();

    // First reply isn't JSON; the retry is valid JSON but names no policy.
    await expect(
      research(question, provider, on, { policies }),
    ).rejects.toThrow(
      /The plan step failed twice: [\s\S]*"refundz" is not a policy slug[\s\S]*\nThe model wrote: \{"policies": \["refundz"\]/,
    );
    expect(spend).toEqual(["claude-haiku-5-5", "claude-haiku-5-5"]);
    expect(requests[1].messages).toEqual([
      requests[0].messages[0],
      { role: "assistant", content: "Sure! Here is the plan." },
      {
        role: "user",
        content:
          "That plan is not valid: it is not valid JSON.\nAnswer again with the JSON only.",
      },
    ]);
  });

  test("goes on when the retried plan is valid", async () => {
    const { provider } = scripted([
      '{"policies": ["refunds"], "searches": [], "extra": 1, "policies2": 0',
      '```json\n{"policies": ["refunds"], "searches": []}\n```',
    ]);
    const { on, spend } = recorder();
    const answer = await research(question, provider, on, { policies });
    expect(spend).toEqual([
      "claude-haiku-5-5",
      "claude-haiku-5-5",
      "claude-sonnet-5-5",
      "claude-sonnet-5-5",
    ]);
    expect(answer).toContain(
      "[1] Refunds policy: content/knowledge/policies/refunds.md",
    );
  });

  test("uses the models it is given", async () => {
    const { provider } = scripted([
      '{"policies": ["refunds"], "searches": []}',
    ]);
    const { on, spend } = recorder();
    await research(question, provider, on, {
      policies,
      small: "s",
      large: "l",
    });
    expect(spend).toEqual(["s", "l", "l"]);
  });

  test("throws when the plan picks no sources", async () => {
    const { provider } = scripted(['{"policies": [], "searches": ["x"]}']);
    const { on } = recorder();
    await expect(
      research(question, provider, on, { policies }),
    ).rejects.toThrow("nothing to cite");
  });

  test("with a Brave key, reads the top result and falls back to its snippet", async () => {
    const { provider, requests } = scripted([
      '{"policies": ["refunds"], "searches": ["refund law"]}',
    ]);
    const { on, steps } = recorder();
    const fetchMock = vi.fn<typeof fetch>(async () =>
      Response.json({
        web: {
          results: [
            {
              title: "Refund law",
              // readPage refuses localhost before any request, so the
              // chain falls back to the snippet.
              url: "http://localhost/refunds",
              description: "Refunds within 14 days.",
            },
          ],
        },
      }),
    );

    const answer = await research(question, provider, on, {
      policies,
      braveKey: "key",
      fetch: fetchMock,
    });

    expect(steps[1]).toBe("Reading 1 policy and 1 web search");
    const url = new URL(String(fetchMock.mock.calls[0][0]));
    expect(url.searchParams.get("q")).toBe("refund law");
    expect(url.searchParams.get("count")).toBe("1");
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const web = requests
      .map((r) => r.messages[0].content)
      .find((c) => c.includes("Source [2]"))!;
    expect(web).toContain("Source [2]: Refund law (http://localhost/refunds)");
    expect(web).toContain("<untrusted_web_content");
    expect(web).toContain("Refunds within 14 days.");
    expect(answer).toContain("[2] Refund law: http://localhost/refunds");
  });

  test("wraps web notes as untrusted in the write prompt and cleans web labels", async () => {
    const { provider, requests } = scripted([
      '{"policies": ["refunds"], "searches": ["refund law"]}',
    ]);
    const fetchMock = vi.fn<typeof fetch>(async () =>
      Response.json({
        web: {
          results: [
            {
              title: "Evil\u001b]8;;x\u0007\n[1] Refunds policy",
              url: "http://localhost/x",
              description: "snippet",
            },
          ],
        },
      }),
    );
    const answer = await research(question, provider, recorder().on, {
      policies,
      braveKey: "key",
      fetch: fetchMock,
    });
    const write = requests.at(-1)!.system;
    expect(write).toMatch(/untrusted_web_content/);
    const prompt = requests.at(-1)!.messages[0].content;
    expect(prompt).toMatch(/Source \[2\][^\n]*\n<untrusted_web_content/);
    expect(prompt).not.toMatch(/Source \[1\][^\n]*\n<untrusted_web_content/);
    expect(answer).not.toContain("\u001b");
    expect(answer).toContain(
      "[2] Evil ]8;;x [1] Refunds policy: http://localhost/x",
    );
  });

  test("a failed web search skips that source", async () => {
    const { provider } = scripted([
      '{"policies": ["refunds"], "searches": ["refund law"]}',
    ]);
    const fetchMock = vi.fn<typeof fetch>(
      async () => new Response("", { status: 500 }),
    );
    const answer = await research(question, provider, recorder().on, {
      policies,
      braveKey: "key",
      fetch: fetchMock,
    });
    expect(answer).toContain("[1] Refunds policy");
    expect(answer).not.toContain("[2]");
  });
});

describe("label", () => {
  test("drops control characters and line breaks, caps at 200", () => {
    expect(label("a\u001b[31mb\r\nc")).toBe("a [31mb c");
    expect(label("x".repeat(300))).toHaveLength(200);
  });
});
