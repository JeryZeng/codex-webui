import { expect, test } from "bun:test";
import { drivePath, mountedFile, mountPath, windowsDisplayPath, windowsDriveRoots, windowsRuntime } from "../windows-runtime";

test("Windows drive paths round trip without exposing a WSL path to the Windows agent", () => {
  const folder = "\\\\?\\D:\\code\\项目 A";
  expect(windowsDisplayPath(folder)).toBe("D:/code/项目 A");
  expect(mountPath(folder)).toBe("/mnt/d/code/项目 A");
  expect(drivePath(mountPath(folder))).toBe("D:/code/项目 A");
  expect(drivePath(mountPath("c:/"))).toBe("C:/");
  expect(mountPath("/D:/code/nested/../file")).toBe("/mnt/d/code/file");
  expect(decodeURIComponent(mountedFile("file:///D:/code/test%20file.txt"))).toBe("/mnt/d/code/test file.txt");
  expect(decodeURIComponent(mountedFile("dir%5Ctest.txt"))).toBe("dir/test.txt");
});

test("Windows paths reject host paths, UNC shares, relative drives and alternate streams", () => {
  for (const input of ["/etc/passwd", "C:folder", "C:/code/a.txt:stream", "//server/share", "D:/a\0b"]) {
    expect(() => mountPath(input)).toThrow();
    expect(() => mountedFile(input)).toThrow();
  }
  expect(() => drivePath("/tmp")).toThrow();
});

test("Windows backend requires explicit configuration and independent roots", () => {
  expect(windowsRuntime({})).toBeNull();
  const env = {CODEX_WEBUI_WINDOWS_EXE:"/mnt/c/bin/codex.exe"};
  expect(() => windowsRuntime(env)).toThrow();
  expect(windowsRuntime({...env,CODEX_WEBUI_WINDOWS_ROOTS:"D:/code;E:/work"})?.roots)
    .toEqual(["/mnt/d/code","/mnt/e/work"]);
  expect(windowsRuntime({...env,CODEX_WEBUI_WINDOWS_ROOTS:"D:/code"})?.accessRoots()).toEqual(["/mnt/d/code"]);
  expect(windowsRuntime({...env,CODEX_WEBUI_WINDOWS_ROOTS:"D:/code;*"})?.roots[0]).toBe("/mnt/d/code");
});

test("discover mounted Windows drives without including unrelated WSL mounts", () => {
  const entries = [
    "20 1 0:2 / /mnt/d rw - 9p D:\\134 rw",
    "21 1 0:3 / /mnt/c rw - drvfs C: rw",
    "22 1 0:4 / /mnt/e rw - ext4 /dev/sdc rw",
    "23 1 0:5 / /mnt/f rw - 9p other rw",
    "24 1 0:6 / /mnt/wsl rw - tmpfs tmpfs rw",
  ];
  expect(windowsDriveRoots(entries.join("\n"))).toEqual(["/mnt/c", "/mnt/d"]);
  expect(windowsDriveRoots(entries.slice(1).join("\n"))).toEqual(["/mnt/c"]);
});
