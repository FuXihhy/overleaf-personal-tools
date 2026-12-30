# Windows 安装入口

**[Windows 0.12.37 发布包](https://github.com/FuXihhy/overleaf-personal-tools/releases/tag/v0.12.37-windows)** 基于 v0.12.36。请使用这个标签下的同版扩展和源码，或从 Git 检出 `windows/sync-0.12.37`。已有用户保留原工作区，用下方命令更新两个本机程序，随后在 Chrome 扩展管理页重新加载，再刷新 Overleaf。查看[本次变动、已修复问题与验收边界](windows-sync-0.12.37.md)。

Windows 支持已经合入默认分支，包括 Native Messaging 注册、私有存储、Codex Desktop named pipe、本机 TeX AppContainer 和共享的项目缓存模式。旧 v0.12.14 发布包不含这些 Windows 实现，请使用当前版本的扩展与同版本源码。

- [完整安装、更新与卸载指南](installation.md#3-windows-本机连接)：从所需功能选择组件。
- [安装脚本与真实交互验收](../acceptance/README.md)：统一脚本、合成项目及通过标准。
- [Windows 实现与权限说明](windows-development.md)：程序位置、工作区、TeX capability 和数据边界。
- [历史实测证据](../acceptance/evidence/2026-11-06/README.md)：标明具体版本与未覆盖范围；不代表新用户机器已验收。

普通 PowerShell 中，从源码根目录运行：

```powershell
python -X utf8 scripts/windows-acceptance.py --setup --workspace 'C:\path\to\Overleaf'
```

只用自备 API、不使用 Codex 时将 `--workspace ...` 换成 `--api-only`。安装前准备 Chrome 145+、Node.js 22+、pnpm 和 Python 3.9+；脚本不会安装 Chrome、Codex 或 TeX Live。之后仍需在 Chrome 加载 `dist` 并完成真实交互检查。

源码和发布包不包含原电脑的 API 密钥、Codex 登录、聊天记录或稿件缓存；换电脑后使用自己的登录与配置。

## 本机预览偏好

Windows 通过同版源码中的命令行工具管理 macOS Personal Tools 提供的四个选项。需要注册预览助手，使用 MathJax 时无需安装 TeX Live。默认不设置任何覆盖。将示例 ID 换成项目网址中 `/project/` 后面的 24 位十六进制字符串。第一条查看本机默认值，第二条修改默认值，第三条只改指定项目。

```powershell
python -X utf8 scripts/windows-preferences.py
python -X utf8 scripts/windows-preferences.py --completion on --preview on --engine mathjax
python -X utf8 scripts/windows-preferences.py --project 0123456789abcdef01234567 --engine tex --compiler xelatex
```

刷新项目页后生效。本机项目值优先，其次是浏览器已有的项目设置。只有尚无浏览器项目设置的项目才采用本机默认值，其余沿用扩展设置。切换引擎不会替你选择云端或本机服务。此工具不写入 Chrome 保存的原值，也不能设置模型、权限或密钥。

`--completion` 和 `--preview` 可选 `on` 或 `off`，`--engine` 可选 `mathjax` 或 `tex`，`--compiler` 可选 `pdflatex`、`xelatex` 或 `lualatex`。单项传入 `inherit` 取消该项覆盖。加 `--clear` 清空当前范围的全部覆盖，省略 `--project` 时只清空默认值。没有其它参数时，命令只显示所选范围的覆盖。
