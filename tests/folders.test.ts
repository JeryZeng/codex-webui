import { describe, expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createFolder, listFolders, resolveBrowsePath } from "../folder-service.js";

describe("folder browser", () => {
  test("creates only a new direct child and preserves existing entries", () => {
    const root = mkdtempSync(join(tmpdir(), "codex-webui-create-"));
    mkdirSync(join(root, "projects"));
    const create = (name: string) => createFolder("~/projects", name, [root], root);
    const folder = create("项目 A");
    expect(folder).toEqual({name:"项目 A", path:join(root, "projects", "项目 A")});
    expect(listFolders(join(root, "projects")).folders).toEqual([folder]);
    expect(() => create("项目 A")).toThrow(/EEXIST/);
    writeFileSync(join(root, "projects", "file"), "keep");
    expect(() => create("file")).toThrow(/EEXIST/);
    for (const name of ["", " ", ".", "..", "../escape", "/absolute", "a/b", "a\\b", "a\0b"]) {
      expect(() => create(name)).toThrow("single folder name");
    }
    expect(() => createFolder(join(root, "missing"), "child", [root])).toThrow();
    expect(readdirSync(root)).toEqual(["projects"]);
  });

  test("lists only visible directories in stable order", () => {
    const root = mkdtempSync(join(tmpdir(), "codex-webui-folders-"));
    mkdirSync(join(root, "zeta"));
    mkdirSync(join(root, "Alpha"));
    mkdirSync(join(root, ".secret"));
    writeFileSync(join(root, "file.txt"), "x");
    expect(listFolders(root).folders.map((item) => item.name)).toEqual(["Alpha", "zeta"]);
    expect(listFolders(root)).not.toHaveProperty("files");
    writeFileSync(join(root, ".private"), "x");
    symlinkSync(join(root, "file.txt"), join(root, "file-link"));
    expect(listFolders(root, [root], { includeFiles: true }).files).toEqual([
      { name: "file.txt", path: join(root, "file.txt") },
    ]);
  });

  test("allows browsing only under configured roots", () => {
    const home = join(tmpdir(), "codex-webui-home");
    expect(resolveBrowsePath("~/projects", [home], home)).toBe(join(home, "projects"));
    expect(() => resolveBrowsePath("/etc", [home], home)).toThrow("outside allowed roots");
  });

  test("returns parent only when parent is still allowed", () => {
    const root = mkdtempSync(join(tmpdir(), "codex-webui-parent-"));
    const child = join(root, "child"); mkdirSync(child);
    expect(listFolders(child, [root]).parent).toBe(root);
    expect(listFolders(root, [root]).parent).toBeNull();
  });

  test("rejects a symbolic link that escapes an allowed root", () => {
    const root = mkdtempSync(join(tmpdir(), "codex-webui-symlink-root-"));
    const outside = mkdtempSync(join(tmpdir(), "codex-webui-symlink-outside-"));
    const link = join(root, "outside");
    symlinkSync(outside, link);
    expect(() => resolveBrowsePath(link, [root], root)).toThrow("outside allowed roots");
    expect(() => listFolders(link, [root])).toThrow("outside allowed roots");
    expect(() => createFolder(link, "child", [root])).toThrow("outside allowed roots");
    expect(() => createFolder(outside, "child", [root])).toThrow("outside allowed roots");
    expect(readdirSync(outside)).toEqual([]);
  });
});
