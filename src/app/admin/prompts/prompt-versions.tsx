import type { PromptVersion } from "@/lib/prompts";

import { SplitForm } from "./split-form";
import { VersionForm } from "./version-form";

/** The versions of the prompt, with the forms that change them. */
export function PromptVersions({
  versions,
}: {
  /** Newest first. */
  versions: readonly PromptVersion[];
}) {
  // The split form runs in the browser and doesn't need the texts.
  const rows = versions.map(({ version, note, share, createdAt }) => ({
    version,
    note,
    share,
    createdAt,
  }));
  return (
    <div className="flex flex-col gap-10">
      <div className="flex flex-col gap-5">
        <SplitForm versions={rows} />
        <div className="text-[15px]/5.5">
          {versions.map(({ version, text }) => (
            <details key={version} className="border-b">
              <summary className="min-h-11 cursor-pointer py-[11px] font-medium">
                Read version {version}
              </summary>
              <p className="mb-4 max-w-[68ch] wrap-anywhere whitespace-pre-line">
                {text}
              </p>
            </details>
          ))}
        </div>
      </div>

      <section aria-labelledby="add" className="flex flex-col gap-3">
        <div>
          <h2 id="add" className="text-lg/6.5 font-semibold">
            Add a version
          </h2>
          <p className="mt-0.5 text-sm text-muted-foreground">
            It starts from the newest version and gets no traffic until you save
            a split.
          </p>
        </div>
        <VersionForm newest={versions[0]?.text ?? ""} />
      </section>
    </div>
  );
}
