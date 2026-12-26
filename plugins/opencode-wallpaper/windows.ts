import { execFile } from "node:child_process"
import { randomUUID } from "node:crypto"
import { lstat, readFile, rename, rm, writeFile } from "node:fs/promises"
import { isDeepStrictEqual, promisify } from "node:util"
import { isAbsolute, join } from "node:path"
import { applyEdits, modify, parse, type ParseError } from "jsonc-parser"

const fields = ["backgroundImage", "backgroundImageOpacity", "backgroundImageStretchMode"] as const
type Background = Partial<Record<typeof fields[number], unknown>>
type Wallpaper = { enabled: boolean; image: string; darkness: number; previous: string }
export class RestoreFailed extends Error {}

export function profileId(value = "") {
  return /^\{?[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\}?$/i.test(value)
    ? value.replace(/[{}]/g, "").toLowerCase() : ""
}

export async function terminalFile() {
  const root = process.env.LOCALAPPDATA
  if (!root || !isAbsolute(root)) throw new Error("找不到 LOCALAPPDATA。")
  const file = join(root, "Packages", "Microsoft.WindowsTerminal_8wekyb3d8bbwe", "LocalState", "settings.json")
  if (!(await lstat(file)).isFile()) throw new Error("需要 Windows Terminal 正式版的普通 settings.json 文件。")
  return file
}

export async function validateWindowsImage(path: string) {
  const script = `$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.Drawing;
    $img=[System.Drawing.Image]::FromFile($env:OPENCODE_WALLPAPER_FILE);
    try { if ($img.RawFormat.Guid -notin @([System.Drawing.Imaging.ImageFormat]::Png.Guid,[System.Drawing.Imaging.ImageFormat]::Jpeg.Guid)) { throw 'Invalid image' } }
    finally { $img.Dispose() }`
  await promisify(execFile)(join(process.env.SystemRoot!, "System32/WindowsPowerShell/v1.0/powershell.exe"),
    ["-NoProfile", "-NonInteractive", "-Command", script],
    { windowsHide: true, timeout: 15000, env: { ...process.env, OPENCODE_WALLPAPER_FILE: path } })
}

function readProfile(text: string, id: string) {
  const errors: ParseError[] = []
  const config = parse(text, errors, { allowTrailingComma: true })
  const list = config?.profiles?.list
  if (errors.length || !Array.isArray(list)) throw new Error("Windows Terminal 配置格式无效。")
  const indices = list.flatMap((p, i) => id && typeof p?.guid === "string" && profileId(p.guid) === id ? [i] : [])
  if (indices.length !== 1) throw new Error("无法唯一匹配当前 WT_PROFILE_ID，未修改终端配置。")
  const index = indices[0]
  return { config, index, profile: list[index] }
}

function background(s: Wallpaper): Background {
  return { backgroundImage: s.image, backgroundImageOpacity: (100 - s.darkness) / 100, backgroundImageStretchMode: "uniformToFill" }
}

export function editProfile(source: string, id: string, old: Wallpaper, next: Wallpaper) {
  const bom = source.startsWith("\uFEFF") ? "\uFEFF" : ""
  let text = source.slice(bom.length)
  const { config, index, profile } = readProfile(text, id)
  const current = Object.fromEntries(fields.filter(k => Object.hasOwn(profile, k)).map(k => [k, profile[k]]))
  if (old.enabled && !isDeepStrictEqual(current, background(old))) {
    throw new Error("终端壁纸已被外部修改。为避免覆盖，未写入。请先恢复上次保存的背景设置。")
  }
  const previous = old.enabled ? old.previous : JSON.stringify(current)
  const desired: Background = next.enabled ? background(next) : JSON.parse(previous)
  for (const key of fields) {
    if (desired[key] === profile[key]) continue
    const edits = modify(text, ["profiles", "list", index, key], desired[key], {})
    text = applyEdits(text, edits)
    if (desired[key] === undefined) delete profile[key]
    else profile[key] = desired[key]
  }
  if (!isDeepStrictEqual(readProfile(text, id).config, config)) throw new Error("无法安全编辑配置。")
  return { text: bom + text, previous: next.enabled ? previous : "", name: profile.name || id }
}

async function replace(file: string, expected: string, content: string) {
  const temp = `${file}.${randomUUID()}.tmp`
  await writeFile(temp, content, { flag: "wx" })
  try {
    if (await readFile(file, "utf8") !== expected) throw new Error("终端配置已变化，请重试。")
    await rename(temp, file)
  } finally { await rm(temp, { force: true }).catch(() => {}) }
}

export async function saveWindows(file: string, id: string, old: Wallpaper, next: Wallpaper,
  confirm: (message: string) => Promise<boolean | undefined>, persist: () => Promise<void>) {
  const source = await readFile(file, "utf8")
  const result = editProfile(source, id, old, next)
  const backup = `${file}.wallpaper.bak.${randomUUID()}`
  if (!await confirm(`将${next.enabled ? "永久设置" : "恢复"}「${result.name}」的背景，影响所有使用此配置的窗口和标签页。退出 OpenCode 不撤销。备份：${backup}`)) return false
  await writeFile(backup, source, { flag: "wx" })
  await replace(file, source, result.text)
  next.previous = result.previous
  try { await persist() } catch (error) {
    try { await replace(file, result.text, source) } catch {
      throw new RestoreFailed(`保存和回滚均失败，请核对终端配置。备份：${backup}`)
    }
    throw error
  }
  return true
}
