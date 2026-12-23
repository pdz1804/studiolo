import type { ReactNode } from "react";

/** The source a red-pen untrusted chip names, from the writer stored with the item. */
export function untrustedLabel(writer: string | undefined, detailed = false): string {
  const source = writer === "outside_agent" ? "From an outside agent" : "From the web";
  return detailed ? `${source}, untrusted` : source;
}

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
