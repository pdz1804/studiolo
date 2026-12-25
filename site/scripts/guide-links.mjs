// Guides link to each other as files (`install.md#anchor`), which works when they are read on
// GitHub. In the built site the same link has to be the page address.

/** @param {{ base: string }} options */
export function guideLinks({ base }) {
  const rewrite = (node) => {
    const match = node.url && /^([a-z0-9-]+)\.md(#.*)?$/.exec(node.url);
    if (match) {
      const page = match[1] === "index" ? "" : `${match[1]}/`;
      node.url = `${base}/guide/${page}${match[2] ?? ""}`;
    }
    node.children?.forEach(rewrite);
  };
  return rewrite;
}
