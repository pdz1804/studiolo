import type { ReactNode } from "react";

/** A small status or label chip. `web` is the red-pen "from the web, untrusted" marker. */
export function Tag({
  kind,
  children,
}: {
  kind?: "draft" | "web" | "ok" | "sys";
  children: ReactNode;
}) {
  return <span className={kind ? `tag ${kind}` : "tag"}>{children}</span>;
}
