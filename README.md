# 电脑操作发光特效

[![License: MITNC-1.0](https://img.shields.io/badge/License-MITNC--1.0-red.svg)](LICENSE)

为 DeepSeek Harness 的自动电脑操作（Computer Use）补上桌面视觉反馈：操作时整块屏幕的四边亮起钴蓝色发光边框，边框内侧有 24 个沿四边漂浮、明灭的蓝白粒子；指针操作前出现虚拟指针，点击、拖拽和移动带有动画。

插件监听 DSH Host 的 `cua/operation-prepare`、`cua/operation-submit` 与清理事件，并驱动原生 animator，不修改 CUA 的输入逻辑，不采集屏幕内容，也不发起网络请求。

## 安装

要求：DeepSeek Harness `0.3.0-rc.2`、Windows x64。

```powershell
dsh plugin --profile web add dsh-cua-glow
```

安装后重启 `dsh web`，在侧边栏 **插件** 中确认已启用「自动电脑操作」与「电脑操作发光特效」。

## 使用

- 在 DSH 侧边栏打开 **插件**，确认已启用「自动电脑操作」和「电脑操作发光特效」。
- 到插件页的「自动电脑操作」项，展开 **偏好设置**，打开 **显示操作动画**。关闭后保留静态边框和指针；Windows 的减少动画设置同样会切换为静态模式。
- 效果按需启动：首次电脑操作时才启动 animator 子进程。操作结束后整屏边框约保留 60 秒、指针约 30 秒；轮次结束或 Agent 释放时提前清除。边框覆盖整个显示器，不创建测试窗口或弹窗。
- 粒子由 GPU shader 时钟驱动，边框点亮期间约 30 fps 持续渲染；没有额外贴图或 CPU 粒子对象。不需要时可关闭「显示操作动画」。

## 范围与限制

- 当前 bundle 只包含 Windows x64 的原生 animator：`native/bin/win32-x64/dsh-cua-animator.exe`。其他平台不会生效。
- 本 bundle 的补丁会停用内置 `cua-animations` 行，由本插件接管，避免两个 animator 重复绘制。
- 没有 `windowId` 的指针输入不会显示虚拟指针；键盘与文本输入不显示指针。
- `window: "0"` 是 animator 的整屏锚点：Host 在操作完成时用它点亮整块屏幕，指针仍使用实际目标窗口的坐标。
- 开启动画会为指针操作增加少量延迟并占用额外资源。`index.js` 支持可选配置 `timeoutMs`（默认 10000，单位毫秒；仅限制动画等待时间）。
- 若原生 animator 启动失败，Host 日志会有 `cua-glow` 警告；CUA 操作本身仍可继续。

## 组成

- `index.js`：Host 插件和 CUA 事件接线。
- `animator.js`：animator 子进程管理、协议解析与退出清理。
- `native/`：来自 `@deepseek-ai/dsh-cua-animations` 0.3.0-rc.2 的原生工程和构建脚本。
- `native/bin/win32-x64/`：已构建的 animator、它依赖的程序集、`dsh-cua-animator.exe.config` 和构建校验记录。

## 重建

在 Windows x64 安装 .NET SDK 后，在本目录运行：

```powershell
node native/build.mjs
```

脚本会把可执行文件写到 `native/bin/win32-x64/`。只修改 `index.js` 或 `animator.js` 不需要重建。
当前 exe 是用 PowerShell 7 自带的 Roslyn 5.9 编译、并嵌入上游 `app.manifest` 的；为兼容这种 net48 手动构建，`WindowFeedback.cs` 中两处仅限 .NET Core 的 API 改用了 `Net48Compat.cs` 中的等价实现，`App.config` 提供 3 条程序集绑定重定向。它们都位于上游 .NET SDK 项目的源码/输出目录中，所以两种构建方式均可使用。
此外，针对 Windows 拒绝跨进程相对 Z 序调整（`ERROR_ACCESS_DENIED`）的情况，`WindowFeedback.PlaceAbove` 把「定位并显示」与「Z 序调整」拆成两次 `SetWindowPos`，并带一个置顶回退；否则一次失败的 Z 序调整也会让 1×1 的覆盖层一直不可见。

## 回滚

在 DSH 插件管理中禁用或卸载「电脑操作发光特效」即可；卸载会停止 animator 进程。上游代码的 MIT 许可和归属见 `LICENSE.upstream` 与 `THIRD-PARTY-NOTICES.md`。

## License

本仓库原创代码采用 **MITNC-1.0（MIT + NO CLAUDE）**，source-available（非 OSI 开源许可）。详见 [LICENSE](LICENSE)，背景见 [the-shop/mitnc](https://github.com/the-shop/mitnc)。改编自 `@deepseek-ai/dsh-cua-animations` 的上游代码仍按 MIT 许可，归属与许可声明见 `LICENSE.upstream` 与 `THIRD-PARTY-NOTICES.md`。
