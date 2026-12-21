import type { ComponentProps } from "react";
import { cn } from "cn";

import { Button } from "@/components/ui/button";

/** The page's outline button: 44px tall on phones, readable when disabled. */
export function ForgetButton({
  className,
  ...props
}: ComponentProps<typeof Button>) {
  return (
    <Button
      variant="outline"
      className={cn(
        "h-9 border-[#d4d4d4] px-3.5 disabled:bg-muted disabled:text-[#595959] disabled:opacity-100 max-sm:h-11",
        className,
      )}
      {...props}
    />
  );
}
