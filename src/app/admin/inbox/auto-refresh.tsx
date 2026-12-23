"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

import { pollWhileVisible } from "./poll";

const INTERVAL_MS = 2_000;

/** Reruns the page every 2 seconds while `active` and the tab is visible. */
export function AutoRefresh({ active }: { active: boolean }) {
  const router = useRouter();
  useEffect(() => {
    if (!active) return;
    return pollWhileVisible(document, () => router.refresh(), INTERVAL_MS);
  }, [active, router]);
  return null;
}
