import { randomUUID } from "node:crypto"
import { copyFile, mkdir, rm, stat } from "node:fs/promises"
import { constants } from "node:fs"
import { homedir } from "node:os"
import { basename, dirname, extname, isAbsolute, join } from "node:path"

const home = homedir()
const data = process.env.XDG_DATA_HOME || ""
const directory = join(isAbsolute(data) ? data : join(home, ".local/share"), "opencode-wallpaper")

export function isImageFile(name: string) {
  return [".jpg", ".jpeg", ".png"].includes(extname(name).toLowerCase())
}

export function imported(path: string) {
  return dirname(path) === directory && /^wallpaper-[a-f0-9-]{36}\.(png|jpe?g)$/.test(basename(path))
}

// A fresh name lets a failed save roll back without overwriting the current image.
export async function importImage(input: string, validate: (path: string) => Promise<void>) {
  const source = input.startsWith("~/") ? join(home, input.slice(2)) : input
  const ext = extname(source).toLowerCase()
  if (!isAbsolute(source) || !isImageFile(source) || !(await stat(source)).isFile()) {
    throw new Error("请选择本地 PNG 或 JPEG 文件。")
  }
  await mkdir(directory, { recursive: true, mode: 0o700 })
  const path = join(directory, `wallpaper-${randomUUID()}${ext}`)
  await copyFile(source, path, constants.COPYFILE_EXCL)
  try {
    await validate(path)
    return path
  } catch (error) {
    await removeImage(path)
    throw error
  }
}

export async function removeImage(path: string) {
  if (imported(path)) await rm(path, { force: true }).catch(() => {})
}
