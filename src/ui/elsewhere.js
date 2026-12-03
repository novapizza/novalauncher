// After a first install, a copy of the app that people downloaded and ran by
// hand may still run from another folder: NovaKey's portable exe or a
// NovaClipboard or NovaKey .app outside the Applications folders (NOV-190).
// The shell lists those copies (running_elsewhere); the user is asked to quit
// them and start the one the launcher installed. Nothing here runs before an
// install has finished, so first paint is not touched.

// "a", "a and b", "a, b and c".
function listText(items) {
  return items.length === 1 ? items[0] : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
}

// Resolves with the notice to show, or null when no other copy runs or the
// shell cannot tell (logged; the install itself succeeded either way).
export async function copiesElsewhereNotice({ invoke, product }) {
  let paths;
  try {
    paths = await invoke("running_elsewhere", { productId: product.slug });
  } catch (error) {
    console.error(`novalauncher: could not look for other running copies of ${product.name}`, error);
    return null;
  }
  if (!Array.isArray(paths) || paths.length === 0 || !paths.every((path) => typeof path === "string")) return null;
  const copies = paths.length === 1 ? "that copy" : "those copies";
  return `${product.name} is also running from ${listText(paths)}. Quit ${copies}, then press Launch to start the one Nova Suite installed.`;
}
