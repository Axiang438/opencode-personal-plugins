/** @jsxImportSource @opentui/solid */
import { readdir, stat } from "node:fs/promises"
import { homedir } from "node:os"
import { dirname, isAbsolute, join, sep } from "node:path"
import type { Context } from "@opencode/plugin/tui/context"
import { batch, createMemo, createSignal, For } from "solid-js"
import { isImageFile } from "./image.ts"

const home = homedir()
const order = new Intl.Collator("zh-CN", { numeric: true })
type Item = { name: string; path: string; folder: boolean }

async function initialDirectory() {
  for (const name of ["Pictures", "图片"]) {
    const path = join(home, name)
    if (await stat(path).then(info => info.isDirectory(), () => false)) return path
  }
  return home
}

async function listing(current: string) {
  const items: Item[] = []
  const parent = dirname(current)
  if (parent !== current) items.push({ name: "..  上一级目录", path: parent, folder: true })
  if (current !== home && parent !== home) items.push({ name: "返回主目录", path: home, folder: true })
  const entries = await readdir(current, { withFileTypes: true }).catch(() => undefined)
  const visible = entries?.filter(entry => !entry.name.startsWith(".") &&
    (entry.isDirectory() || (entry.isFile() && isImageFile(entry.name)))) ?? []
  visible.sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || order.compare(a.name, b.name))
  for (const entry of visible) {
    items.push({ name: entry.isDirectory() ? `${entry.name}/` : entry.name,
      path: join(current, entry.name), folder: entry.isDirectory() })
  }
  const label = current === home || current.startsWith(home + sep) ? `~${current.slice(home.length)}` : current
  return { label, items, readable: !!entries }
}

export async function pickImage(context: Context): Promise<string | undefined> {
  const initial = await listing(await initialDirectory())
  const dialog = context.ui.dialog
  return new Promise(resolve => {
    let closed = false
    dialog.show(() => {
      const [page, setPage] = createSignal(initial)
      const [query, setQuery] = createSignal("")
      const [index, setIndex] = createSignal(0)
      const [loading, setLoading] = createSignal(false)
      const rows = createMemo(() => {
        const text = query().trim().replace(/^"(.*)"$/, "$1")
        if (isAbsolute(text) || text.startsWith("~/")) {
          return [{ name: `导入 ${text}`, path: text, folder: false }]
        }
        return page().items.filter(item => item.name.toLowerCase().includes(text.toLowerCase()))
      })
      const size = () => Math.max(2, Math.min(10, context.renderer.height - 11))
      const start = () => Math.max(0, index() - size() + 1)
      async function choose(item?: Item) {
        if (!item || loading() || closed) return
        if (!item.folder) {
          resolve(item.path)
          dialog.clear()
          return
        }
        setLoading(true)
        const next = await listing(item.path)
        if (closed) return
        batch(() => { setPage(next); setQuery(""); setIndex(0); setLoading(false) })
      }
      return <box paddingX={2} paddingY={1} gap={1}>
        <text fg={context.theme.text.base} wrapMode="none">选择单张壁纸 · {page().label}</text>
        <input focused value={query()} placeholder="搜索当前目录，或粘贴图片绝对路径"
          textColor={context.theme.text.base} focusedTextColor={context.theme.text.base}
          onInput={value => { setQuery(value); setIndex(0) }}
          onKeyDown={event => {
            if (event.name !== "up" && event.name !== "down") return
            event.preventDefault()
            setIndex(i => Math.max(0, Math.min(rows().length - 1, i + (event.name === "down" ? 1 : -1))))
          }} onSubmit={() => void choose(rows()[index()])} />
        <box height={size()}>
          <For each={rows().slice(start(), start() + size())}>{item =>
            <text wrapMode="none" selectable={false} onMouseUp={() => void choose(item)}
              fg={context.theme.text.base}>{item === rows()[index()] ? "› " : "  "}{item.name}</text>
          }</For>
        </box>
        <text fg={context.theme.text.muted}>{loading() ? "读取中…" : !page().readable ? "目录无法读取" : !rows().length ? "无匹配项" : `${index()+1}/${rows().length}  ↑↓ 选择 · Enter 打开 · Esc 取消`}</text>
      </box>
    }, () => { closed = true; resolve(undefined) })
  })
}
