import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Admin overview",
  description: "An overview of the requests in WorkBot.",
};

// A placeholder until WB-10 adds request counts and the latest requests.
export default function AdminOverviewPage() {
  return (
    <>
      <h1 className="text-2xl font-semibold tracking-tight">Overview</h1>
      <p className="mt-2 text-muted-foreground">
        Request counts and the latest requests will appear here.
      </p>
    </>
  );
}
