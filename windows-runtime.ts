import { isAbsolute, resolve, win32 } from "node:path";
import { readFileSync } from "node:fs";

// Keep Codex working directories in Windows form. Translate only at the
// boundary of WSL-hosted file, review and terminal operations.
export function windowsDisplayPath(path: string) {
  return path.replace(/^\\\\\?\\(?=[a-z]:\\)/i, "").replaceAll("\\", "/");
}

export function mountPath(path: string) {
  const value = windowsDisplayPath(path).replace(/^file:\/\/\//i, "").replace(/^\/(?=[a-z]:\/)/i, "");
  if (!/^[a-z]:\//i.test(value) || value.slice(2).includes(":") || value.includes("\0"))
    throw new Error("Expected an absolute Windows drive path");
  const normalized = win32.normalize(value).replaceAll("\\", "/");
  return "/mnt/" + normalized[0].toLowerCase() + normalized.slice(2);
}

export function drivePath(path: string) {
  const match = /^\/mnt\/([a-z])(\/.*)?$/.exec(resolve(path));
  if (!match) throw new Error("Expected a mounted Windows drive");
  return match[1].toUpperCase() + ":" + (match[2] || "/");
}

export function mountedFile(path: string | null) {
  if (!path) throw new Error("Missing file");
  let value = path;
  try { value = decodeURIComponent(path); } catch {}
  value = windowsDisplayPath(value);
  if (/^(?:file:|\/?[a-z]:)/i.test(value)) return encodeURIComponent(mountPath(value));
  if (value.startsWith("/") || value.includes(":")) throw new Error("Invalid Windows file");
  return encodeURIComponent(value);
}

// WSL leaves empty /mnt/<letter> directories behind after drives are removed.
// Only include actual drive mounts, never /mnt itself or unrelated Linux mounts.
export function windowsDriveRoots(mountInfo = readFileSync("/proc/self/mountinfo", "utf8")) {
  const roots = new Set<string>();
  for (const line of mountInfo.split("\n")) {
    const [mount, source] = line.split(" - ");
    const path = mount.split(" ")[4];
    if (!/^\/mnt\/[a-z]$/.test(path) || !source) continue;
    const [type, device] = source.split(" ");
    if ((type === "9p" || type === "drvfs") && device?.slice(0, 2).toLowerCase() === path.at(-1) + ":")
      roots.add(path);
  }
  return [...roots].sort();
}

export function windowsRuntime(env: NodeJS.ProcessEnv) {
  const executable = env.CODEX_WEBUI_WINDOWS_EXE;
  if (!executable) return null;
  const entries = (env.CODEX_WEBUI_WINDOWS_ROOTS || "").split(";").map(s => s.trim()).filter(Boolean);
  const roots = entries.filter(s => s !== "*").map(mountPath);
  if (!isAbsolute(executable) || !roots.length) throw new Error("Configure a Windows Codex executable and project roots");
  const allDrives = entries.includes("*");
  function accessRoots() {
    if (!allDrives) return roots;
    const mounted = windowsDriveRoots();
    if (!mounted.length) throw new Error("No Windows drives mounted");
    return mounted;
  }
  return { executable, roots, accessRoots, shell: env.CODEX_WEBUI_WINDOWS_SHELL || "/mnt/c/Windows/System32/WindowsPowerShell/v1.0/powershell.exe" };
}
