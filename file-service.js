import { lstatSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, isAbsolute, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

export const LOCAL_FILE_MAX_BYTES = 512 * 1024 * 1024;

const inside = (candidate, root) => candidate === root || candidate.startsWith(root.endsWith(sep) ? root : `${root}${sep}`);

function canonicalRoots(roots) {
  const result = [];
  for (const root of roots || []) {
    try {
      const canonical = realpathSync(resolve(root));
      if (!result.includes(canonical)) result.push(canonical);
    } catch { /* Ignore unavailable roots. */ }
  }
  return result;
}

function decodePath(value) {
  try { return decodeURIComponent(value); }
  catch { return value; }
}

export function expandFilePath(value, home) {
  const input = String(value || "").trim();
  if (!input || input.length > 8192 || input.includes("\0")) throw new Error("Invalid file path");
  if (/^file:/i.test(input)) return fileURLToPath(input);
  if (/^sandbox:/i.test(input)) return decodePath(input.replace(/^sandbox:/i, ""));
  if (input === "~") return home;
  if (input.startsWith("~/") || input.startsWith("~\\")) return resolve(home, decodePath(input.slice(2)));
  return decodePath(input);
}

export function resolveLocalFile(input, {
  cwd = process.cwd(),
  home = process.env.HOME || process.cwd(),
  allowedRoots = [home],
  maxBytes = LOCAL_FILE_MAX_BYTES,
} = {}) {
  const expanded = expandFilePath(input, home);
  const candidate = resolve(isAbsolute(expanded) ? expanded : resolve(cwd, expanded));
  const roots = canonicalRoots(allowedRoots);
  if (!roots.length) throw new Error("No file roots are available");

  const metadata = lstatSync(candidate);
  if (metadata.isSymbolicLink() || !metadata.isFile()) throw new Error("File not found");
  const path = realpathSync(candidate);
  if (!roots.some(root => inside(path, root))) throw new Error("File is outside allowed roots");

  const size = statSync(path).size;
  if (size > maxBytes) throw new Error("File is too large");
  return { path, size, filename: basename(path) };
}

// The HTML preview is untrusted. Derive its root from the entry file and
// reject symlinks in every child component, including parent directories.
export function resolvePreviewAsset(entry, resource, options) {
  const file = resolveLocalFile(entry, options);
  if (!/\.html?$/i.test(file.filename)) throw new Error("Expected HTML");
  if (!resource || resource.length > 4096 || /[\\\0]/.test(resource)) throw new Error("Invalid asset");
  const root = dirname(file.path);
  const parts = resource.split("/");
  let path = root;
  for (const part of parts) {
    if (!part || part.startsWith(".")) throw new Error("Invalid asset component");
    path = resolve(path, part);
    if (!inside(path, root) || lstatSync(path).isSymbolicLink()) throw new Error("Invalid asset path");
  }
  if (!/\.(?:html?|css|[cm]?js|json|wasm|png|jpe?g|gif|webp|svg|ico|avif|woff2?|ttf|otf|mp[34]|webm|ogg|wav)$/i.test(path)) {
    throw new Error("Unsupported resource");
  }
  const real = realpathSync(path);
  const stat = statSync(real);
  if (!inside(real, root) || !stat.isFile() || stat.size > 32 * 1024 * 1024) throw new Error("Unavailable");
  return { path: real, size: stat.size, filename: basename(real) };
}
