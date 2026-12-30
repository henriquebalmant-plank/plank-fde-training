import { Suspense } from "react";

import { AdminNav } from "@/app/admin/admin-nav";
import { shownRole } from "@/lib/current-user";

// A layout doesn't run again on every navigation, so it protects nothing: each
// page checks the role where it reads its data. On small screens the nav sits
// above the content.
export default function AdminLayout({ children }: LayoutProps<"/admin">) {
  return (
    <div className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-6 px-4 py-10 sm:px-6 md:flex-row md:gap-10">
      <aside className="md:w-48 md:shrink-0">
        <p className="mb-2 px-2.5 text-[13px] font-medium text-muted-foreground">
          Admin console
        </p>
        <Suspense fallback={<AdminNav role="viewer" />}>
          <Nav />
        </Suspense>
      </aside>
      <main className="min-w-0 flex-1">{children}</main>
    </div>
  );
}

async function Nav() {
  const role = await shownRole();
  return <AdminNav role={role} />;
}
