import { config } from "@/lib/config";

const CAPABILITIES = [
  {
    title: "File and track requests",
    description:
      "Anyone can file a request in seconds and see where it stands, without chasing it by email or chat.",
  },
  {
    title: "Filter and change status",
    description:
      "Find the requests that need you, then move them from open to in progress to done.",
  },
  {
    title: "Company policies in one place",
    description:
      "Every policy lives beside the work it governs, so people read the current version.",
  },
] as const;

export default function Home() {
  return (
    <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col justify-center px-4 py-16 sm:px-6">
      <h1 className="text-3xl font-bold tracking-tight sm:text-5xl">WorkBot</h1>
      <p className="mt-4 max-w-2xl text-base leading-7 text-muted sm:text-lg">
        WorkBot turns your team&apos;s requests, policies and approvals into one
        tracked workflow.
      </p>
      <ul className="mt-10 grid gap-6 sm:grid-cols-3">
        {CAPABILITIES.map((capability) => (
          <li key={capability.title} className="rounded-lg border p-5">
            <h2 className="font-semibold">{capability.title}</h2>
            <p className="mt-2 text-sm leading-6 text-muted">
              {capability.description}
            </p>
          </li>
        ))}
      </ul>
      <div className="mt-10">
        <a
          href={config.appUrl}
          className="inline-flex h-10 items-center rounded-md bg-foreground px-5 text-sm font-medium text-background hover:opacity-90"
        >
          Open WorkBot
        </a>
      </div>
    </main>
  );
}
