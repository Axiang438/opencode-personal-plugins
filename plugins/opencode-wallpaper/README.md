# 壁纸管理器（Wallpaper）

首次安装默认勾选，`--all` 包含此组件。功能默认关闭，安装不会打开配置向导。已有整合包的用户建议在交互安装时保留原有组件并勾选「壁纸管理器」。只安装壁纸时，在仓库根目录运行：

- Linux Terminator：`bash install.sh --only wallpaper`
- Windows Terminal（PowerShell）：`.\install.ps1 --only wallpaper`

启动 OpenCode 后输入 `/wallpaper`。关闭壁纸并保存后，插件停止透明处理，界面恢复当前主题的底色。**卸载插件前请先还原终端背景**，具体步骤见下文。

## Windows 11 · Windows Terminal 正式版

在 Windows Terminal 中用原生 PowerShell 或 CMD 启动 OpenCode，输入 `/wallpaper`，开启、导入 PNG/JPEG、调节暗度，选择「保存并应用」。可直接粘贴带盘符的图片路径（支持双引号）。图片通过系统 Windows PowerShell 和 System.Drawing 校验，不依赖 Python。

**这是持久的终端背景。** 确认后，同一配置的已有和新开窗口、标签页都会使用壁纸，无需运行 OpenCode。退出不会撤销。PowerShell 和 CMD 分别设置；要还原，在对应配置内关闭壁纸并保存。暗度通过图片不透明度调节，实际效果取决于终端底色。

仅针对 Microsoft Store 正式版路径 `%LOCALAPPDATA%\Packages\Microsoft.WindowsTerminal_8wekyb3d8bbwe\LocalState\settings.json`，按 `WT_PROFILE_ID` 匹配 `profiles.list`，不改默认项。请核对确认框中的配置名和文件路径。每次修改前在同目录生成 `settings.json.wallpaper.bak.*`。恢复仅涉及图片、图片不透明度和拉伸方式；若这三项已被手动修改，插件会停止覆盖。备份不含图片，请勿直接用旧文件覆盖后续改动。暂不支持 Preview、便携版、WSL、传统控制台或远程会话。

## Linux Terminator · 首次启用

1. 使用本地 Linux Terminator（验证版本 2.1.3），启用 D-Bus。需要系统 `/usr/bin/python3` 能导入 Terminator 所用的 `configobj`、`dbus` 和 `gi`。暂不支持 SSH、tmux、screen。
2. 输入 `/wallpaper`，打开开关，在「导入单张壁纸」中浏览文件夹、输入关键词搜索当前目录，按 Enter 选择 PNG/JPEG，Esc 取消。优先打开 `~/Pictures` 或 `~/图片`，否则从主目录开始。也可手动输入绝对路径或 `~/` 路径。自动模式支持设置暗度（0–100%，默认 72%），仅处理临时副本。检查恢复配置：只有一个普通配置时预填，否则需手选。请勿同时使用自动切换配置的旧启动脚本。
3. 选择「保存并应用」。首次自动配置会单独征求确认，允许后才在 `$XDG_CONFIG_HOME/terminator/config`（默认 `~/.config/terminator/config`）新增 `OpenCode Wallpaper`，原文件备份在同目录的 `config.wallpaper.bak.*`。不覆盖同名配置或符号链接。拒绝则不写入。也可以选择已有的图片背景配置，使用它原有的暗度和显示模式，无需创建配置。
4. 新建配置后需要手动完全退出并重新打开 Terminator 一次；仅新开标签页可能仍使用旧配置。以后更换图片和调整暗度只需保存。Esc 退出主菜单不保存。关闭并保存会保留选图和设置。

## 图片与透明效果（两种终端通用）

仅导入单张图片。保存时会复制并验证图片，之后使用 `$XDG_DATA_HOME/opencode-wallpaper/`（默认 `~/.local/share/opencode-wallpaper/`）中的副本。原图可以移动或删除。成功替换后清理旧副本；关闭壁纸时保留副本。不轮播。旧版直接引用路径的设置，在启用状态下重新保存一次即可导入。

无需更换主题。启用时通过 OpenTUI 的帧后处理，将当前主题的基础底色和普通面板底色替换为终端默认背景，让代码块、命令输出和侧栏透出壁纸。主题边框色的框线改为白色，主区域与右侧栏之间不额外绘制分隔线。输入框和鼠标悬停的工具卡片使用高层面板底色时也会透明，其他颜色的差异高亮保持原色。打开弹窗时，按渲染树识别全屏半透明遮罩，恢复遮罩下的主题背景（聊天区域继续透明，侧栏和卡片可能恢复原色），并保留弹窗主体及其文字、选中项的不透明背景。不写入主题或 Shell 文件。相同底色的区域也会透出图片。验证版本：OpenCode 2.0.31。

**已知限制：** 部分布局下，打开弹窗或缩放窗口时背景可能明显变暗。渲染效果取决于 OpenCode 和 OpenTUI 版本。

## Terminator · 恢复与清理

不用此功能时先关闭并保存；若需清理，在 Terminator 首选项中删除专用的 `OpenCode Wallpaper` 配置即可。不要直接用旧备份覆盖后续的其他修改。

**恢复配置是手动指定的固定值，不是自动检测。** 不同窗格共用已保存设置。如果各个窗格的原配置不同，请先不要启用自动切换。切换的是整个终端配置，因此字体和配色也取决于所选配置。保存仅立即应用于当前窗格，其他会话下次启动时使用已保存设置。

启动时无法应用不会主动弹窗，可打开 `/wallpaper` 检查。退出时辅助进程通过管道结束信号尝试切回指定配置；终端、D-Bus 或辅助进程异常退出时可能需要手动恢复。
