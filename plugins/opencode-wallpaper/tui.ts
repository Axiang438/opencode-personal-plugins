import { Plugin } from "@opencode/plugin/tui"
import { execFile, spawn } from "node:child_process"
import { fileURLToPath } from "node:url"
import { promisify } from "node:util"
import { revealBackground } from "./transparency.ts"
import { basename } from "node:path"
import { imported, importImage, removeImage } from "./image.ts"
import { profileId, RestoreFailed, saveWindows, terminalFile, validateWindowsImage } from "./windows.ts"
import { pickImage } from "./picker.tsx"

const helper = fileURLToPath(new URL("./terminator.py", import.meta.url))
const python = "/usr/bin/python3"
const managedName = "OpenCode Wallpaper"
const defaults = { enabled: false, image: "", imageName: "", profile: "", restore: "", darkness: 72, pending: "", previous: "" }
type Settings = typeof defaults
type Profile = { name: string; image: boolean; managed: boolean; darkness: string }

function terminator() {
  const env = process.env
  return process.platform === "linux" && env.TERMINATOR_UUID && env.TERMINATOR_DBUS_NAME &&
    env.TERMINATOR_DBUS_PATH && !env.TMUX && !env.STY && !env.SSH_CONNECTION
}

function args(action: string, s: Settings) {
  return ["-IB", helper, action, s.profile, s.restore, s.image, String(s.darkness ?? 72), s.pending ?? ""]
}

function start(settings: Settings) {
  const child = spawn(python, args("apply", settings), {
    stdio: ["pipe", "pipe", "ignore"],
  })
  const closed = new Promise<boolean>((resolve) => {
    child.once("error", () => resolve(false))
    child.once("close", code => resolve(code === 0))
  })
  const ready = new Promise<boolean>((resolve) => {
    child.stdout.once("data", () => resolve(true))
    void closed.then(() => resolve(false))
  })
  return {
    ready,
    closed,
    stop() {
      if (!child.stdin.writableEnded) child.stdin.end()
      return closed
    },
  }
}

export default Plugin.define({
  id: "opencode-wallpaper",
  setup(context) {
    const env = process.env
    const windows = process.platform === "win32"
    const id = windows && env.WT_SESSION && !env.SSH_CONNECTION && !env.TMUX && !env.STY && !env.WSL_DISTRO_NAME
      ? profileId(env.WT_PROFILE_ID) : ""
    const [saved, update] = context.storage.store<Settings>(windows ? `windows-${id || "unsupported"}` : "settings", { initial: defaults })
    const dialog = context.ui.dialog
    let active: ReturnType<typeof start> | undefined
    let resetBackground: (() => void) | undefined
    let disposed = false
    let editing = false
    let problem = ""

    async function apply(settings: Settings) {
      if (settings.enabled) {
        if (!terminator()) throw new Error("仅支持本地 Terminator 窗格，需启用 D-Bus。")
        if (!settings.image || !settings.profile || !settings.restore || settings.profile === settings.restore) {
          throw new Error("请指定图片，并选择不同的壁纸配置和恢复配置。")
        }
      }
      if (active) {
        const previous = active
        active = undefined
        resetBackground?.()
        resetBackground = undefined
        const restored = await previous.stop()
        if (!restored) throw new Error("恢复失败，请检查 Terminator 当前配置。")
      }
      if (disposed || !settings.enabled) return
      const session = start(settings)
      active = session
      if (!await session.ready) {
        active = undefined
        throw new Error("请检查图片和配置。新建配置后需彻底重启 Terminator。")
      }
      if (disposed) return
      try {
        resetBackground = revealBackground(context)
      } catch {
        active = undefined
        await session.stop()
        throw new Error("当前 OpenCode 渲染器不支持背景透明。")
      }
      void session.closed.then(() => {
        if (disposed || active !== session) return
        active = undefined
        resetBackground?.()
        resetBackground = undefined
        problem = "壁纸进程意外退出，请检查终端背景。"
      })
    }

    function showWindows(enabled: boolean) {
      resetBackground?.()
      resetBackground = undefined
      if (enabled && !disposed) {
        try { resetBackground = revealBackground(context) }
        catch { problem = "当前渲染器无法透出终端背景。" }
      }
    }
    if (id && saved.enabled) showWindows(true)
    const startup = saved.enabled && terminator() ? apply({ ...defaults, ...saved }).catch(error => { problem = error.message }) : undefined
    async function open() {
      await startup
      if (windows && !id) {
        await dialog.alert({ title: "未识别 Windows Terminal 配置", message: "请在本机 Windows Terminal 正式版的 PowerShell 或 CMD 中运行，需要 WT_SESSION 和 WT_PROFILE_ID。" })
        return
      }
      const original = { ...defaults, ...saved }
      const draft = { ...original }
      let profiles: Profile[] = []
      let status = windows ? "Windows Terminal · 当前配置永久生效" : "需要本地 Terminator + D-Bus 或原生 Windows Terminal"
      if (terminator()) {
        try {
          const result = await promisify(execFile)(python, ["-IB", helper], { timeout: 3000 })
          profiles = JSON.parse(result.stdout)
          status = "Terminator · 自动透明背景"
          if (!draft.profile && !profiles.some(p => p.name === managedName && !p.managed)) draft.profile = managedName
          const originals = profiles.filter(p => !p.managed)
          if (!draft.restore && originals.length === 1) draft.restore = originals[0].name
        } catch { status = "无法读取 Terminator 配置" }
      }
      while (!disposed) {
        const auto = draft.profile === managedName && !profiles.some(p => p.name === managedName && !p.managed)
        const action = await dialog.select({
          title: `壁纸管理 · ${status}`,
          options: [
            { title: "启用壁纸", value: "toggle", footer: draft.enabled ? "开启" : "关闭" },
            { title: "导入单张壁纸", value: "image", footer: draft.imageName || basename(draft.image) || "未选择" },
            ...(windows ? [] : [{ title: "壁纸配置", value: "profile", footer: auto ? "自动" : draft.profile || "未选择" }]),
            ...(windows || auto ? [{ title: "背景暗度", value: "darkness", footer: `${draft.darkness}%` }] : []),
            ...(windows ? [] : [{ title: "关闭壁纸或退出后切回的终端配置", value: "restore", footer: draft.restore || "未选择" }]),
            { title: "保存并应用", value: "save", description: problem || undefined },
          ],
        })
        if (!action) return
        if (action === "toggle") draft.enabled = !draft.enabled
        if (action === "darkness") {
          const value = await dialog.prompt({ title: "背景暗度（0–100，越大越暗）", value: String(draft.darkness) })
          if (value === undefined) continue
          if (/^\d{1,3}$/.test(value) && Number(value) <= 100) draft.darkness = Number(value)
          else await dialog.alert({ title: "无效暗度", message: "请输入 0 到 100 的整数。" })
        }
        if (action === "image") {
          const path = await pickImage(context)
          if (path) {
            draft.image = path
            draft.imageName = basename(path)
          }
        }
        if (action === "profile" || action === "restore") {
          const choices = profiles.filter(p => action === "restore" ? !p.managed : p.image)
          if (action === "profile" && profiles.length && !profiles.some(p => p.name === managedName)) {
            choices.unshift({ name: managedName, managed: true, image: true, darkness: "" })
          }
          if (!choices.length) {
            await dialog.alert({ title: "没有可选配置", message: profiles.length ? "请在 Terminator 中创建图片背景配置，再回来选择。" : status })
            continue
          }
          const name = await dialog.select({
            title: action === "restore" ? "选择平时使用的 Terminator 配置（所有会话共用）" : "选择图片背景配置",
            options: choices.map(p => ({ title: p.name, value: p.name, footer: action === "restore" && p.name === "default" ? "终端默认配置" : p.managed ? "自动" : p.image ? `暗度 ${p.darkness}` : undefined })),
          })
          if (name) draft[action] = name
        }
        if (action === "save") {
          if (windows && draft.enabled && !draft.image) {
            await dialog.alert({ title: "配置未完成", message: "请先导入壁纸。" })
            continue
          }
          const install = draft.enabled && auto && profiles.length && !profiles.some(p => p.managed)
          if (install) {
            if (!draft.image || !draft.restore) {
              await dialog.alert({ title: "配置未完成", message: "请选择图片和退出时要恢复的配置。" })
              continue
            }
            if (!await dialog.confirm({ title: "首次启用自动壁纸", message: `将在 Terminator 的 config 中新增「${managedName}」并备份已有文件。退出时将切换到「${draft.restore}」。需手动完全重启 Terminator 后生效，是否继续？` })) continue
          }
          const next = { ...draft }
          if (draft.image && (draft.image !== original.image || (draft.enabled && !imported(draft.image)))) {
            try {
              next.image = await importImage(draft.image, windows ? validateWindowsImage : async path => {
                await promisify(execFile)(python, ["-IB", helper, "validate", path], { timeout: 15000 })
              })
              next.imageName = basename(draft.image)
            } catch {
              await dialog.alert({ title: "图片导入失败", message: "请检查图片格式、文件路径和存储权限。原壁纸未被替换。" })
              continue
            }
          }
          if (windows) {
            const persist = () => update(state => { Object.assign(state, next) })
            try {
              if (original.enabled || next.enabled) {
                const ok = await saveWindows(await terminalFile(), id, original, next,
                  message => dialog.confirm({ title: "修改 Windows Terminal 正式版", message }), persist)
                if (!ok) {
                  if (next.image !== original.image) await removeImage(next.image)
                  continue
                }
              } else await persist()
            } catch (error) {
              if (next.image !== original.image && !(error instanceof RestoreFailed)) await removeImage(next.image)
              await dialog.alert({ title: "壁纸设置未保存", message: String(error) })
              continue
            }
            if (next.image !== original.image) await removeImage(original.image)
            problem = ""
            showWindows(next.enabled)
            context.ui.toast.show({ message: problem || "壁纸设置已保存", variant: problem ? "warning" : "success" })
            return
          }
          let backup: string | undefined
          try {
            if (install) {
              const result = await promisify(execFile)(python, args("install", next), { timeout: 15000 })
              const installed = JSON.parse(result.stdout)
              backup = installed.backup || "原先没有配置文件"
              next.pending = installed.instance
            } else {
              await apply(next)
            }
            await update(state => { Object.assign(state, next) })
          } catch (error) {
            if (next.image !== original.image) await removeImage(next.image)
            problem = install ? (backup ? `配置已创建，但设置未保存。备份：${backup}` : "请检查同名配置及文件权限。") : String(error)
            if (!install) try { await apply(original) } catch { problem += " 旧设置未能重新应用。" }
            await dialog.alert({ title: "壁纸设置未保存", message: problem })
            continue
          }
          if (next.image !== original.image) await removeImage(original.image)
          problem = ""
          if (backup) await dialog.alert({ title: "已保存 · 请完全重启 Terminator", message: `下次启动 OpenCode 将自动应用。备份：${backup}` })
          else context.ui.toast.show({ message: "壁纸设置已保存", variant: "success" })
          return
        }
      }
    }
    context.keymap.layer(() => ({ mode: "global", commands: [{
      id: "wallpaper.settings", title: "壁纸管理", palette: true, slash: { name: "wallpaper" },
      run: async () => {
        if (editing) return
        editing = true
        try { await open() } finally { editing = false }
      },
    }] }))
    return () => { disposed = true; resetBackground?.(); void active?.stop() }
  },
})
