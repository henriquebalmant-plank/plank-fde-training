import { AdminNav } from "@/app/admin/admin-nav";

// A Server Component: only the nav, which reads the current path, runs in
// the browser. On small screens the nav sits above the content.
export default function AdminLayout({ children }: LayoutProps<"/admin">) {
  return (
    <div className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-6 px-4 py-10 sm:px-6 md:flex-row md:gap-10">
      <aside className="md:w-48 md:shrink-0">
        <p className="mb-2 px-2.5 text-xs font-medium tracking-wide text-muted-foreground uppercase">
          Admin console
        </p>
        <AdminNav />
      </aside>
      <main className="min-w-0 flex-1">{children}</main>
    </div>
  );
}
