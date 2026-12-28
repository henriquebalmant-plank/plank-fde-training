import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import Markdown from "react-markdown";

import { Badge } from "@/components/ui/badge";
import { getPolicy, listPolicies } from "@/lib/policies";
import { TEAM_LABELS } from "@/lib/request-model";

type Props = { params: Promise<{ slug: string }> };

// UTC because `updated` is a day, which a zone west of UTC would show as the
// day before.
const dateFormat = new Intl.DateTimeFormat("en-US", {
  dateStyle: "medium",
  timeZone: "UTC",
});

// Every policy file becomes a page at build time.
export async function generateStaticParams() {
  const policies = await listPolicies();
  return policies.map((policy) => ({ slug: policy.slug }));
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const policy = await getPolicy((await params).slug);
  return policy ? { title: policy.title, description: policy.summary } : {};
}

export default async function PolicyPage({ params }: Props) {
  const policy = await getPolicy((await params).slug);
  if (!policy) notFound();

  return (
    <main className="mx-auto w-full max-w-3xl px-4 py-10 sm:px-6">
      <Link
        href="/policies"
        className="text-sm text-muted-foreground underline-offset-4 hover:underline"
      >
        ← All policies
      </Link>
      <h1 className="mt-4 text-2xl font-semibold tracking-tight">
        {policy.title}
      </h1>
      <div className="mt-2 flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
        <Badge variant="secondary">{TEAM_LABELS[policy.owner]}</Badge>
        <span>
          Updated{" "}
          <time dateTime={policy.updated}>
            {dateFormat.format(new Date(policy.updated))}
          </time>
        </span>
      </div>
      <p className="mt-4 text-muted-foreground">{policy.summary}</p>

      <article className="prose prose-neutral mt-8 max-w-none dark:prose-invert">
        <Markdown>{policy.body}</Markdown>
      </article>
    </main>
  );
}
