import type { ComponentProps } from "react";
import type { Metadata } from "next";

import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { config, type Environment } from "@/lib/config";
import { customer } from "@/lib/customer";

export const metadata: Metadata = {
  title: "Settings",
  description: `The environment and commit of the ${customer.assistant} deployment serving this page.`,
};

const environmentBadge: Record<
  Environment,
  ComponentProps<typeof Badge>["variant"]
> = {
  production: "default",
  preview: "secondary",
  development: "outline",
  local: "outline",
};

// A Server Component with no request data, so it is prerendered at build
// time. Vercel builds every deployment with its own VERCEL_ENV and commit,
// so the values shown always match the deployment serving the page.
export default function SettingsPage() {
  return (
    <div className="max-w-2xl">
      <h1 className="text-2xl font-semibold tracking-tight">Settings</h1>

      <Card className="mt-6">
        <CardHeader>
          <CardTitle>Deployment</CardTitle>
          <CardDescription>
            Where this copy of {customer.assistant} is running and the commit it
            was built from.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <dl className="grid grid-cols-[auto_1fr] items-center gap-x-6 gap-y-3">
            <dt className="text-muted-foreground">Environment</dt>
            <dd>
              <Badge variant={environmentBadge[config.environment]}>
                {config.environment}
              </Badge>
            </dd>
            <dt className="text-muted-foreground">Commit</dt>
            <dd>
              <code className="font-mono">{config.commit}</code>
            </dd>
          </dl>
        </CardContent>
      </Card>
    </div>
  );
}
