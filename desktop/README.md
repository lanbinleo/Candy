# Linux 桌面速记

Candy 桌面版使用 Electron 载入随包构建的 SvelteKit 页面。登录、速记和任务同步走当前 Candy 服务器。先更新服务端，再启用包含时分和备注的新客户端。原有 SQLite 数据启动时自动补充可空字段。

## NixOS 本地构建

在项目根目录使用 Node 24、pnpm 11 和带 Electron 的 nixpkgs。先构建静态网页，随后把桌面程序及网页放入同一 Nix 包。

```bash
pnpm --dir web install --frozen-lockfile
pnpm --dir web build
mkdir -p desktop/build
nix-build desktop -o desktop/build/candy
./desktop/build/candy/bin/candy-capture
```

首次启动填写站点根地址并用现有密码登录。远程站点使用 HTTPS，本机回环可用 HTTP。切换服务器保留各自的本地队列。若旧服务器还有待同步记录，切回旧地址即可继续同步。不要在有待同步内容时清除应用数据。

将构建产物的 bin 目录放到桌面会话的 PATH，或者将下方配置里的 candy-capture 替换成可执行文件的绝对路径。也可以通过系统或 Home Manager 将此目录提供的 Nix 包加入用户环境。

## niri 和左右 Alt

[示例配置](niri.kdl)含三个独立部分。按需并入已有设置，保留已有键盘布局和 XKB 选项。不要覆盖整份配置。

- 默认键盘布局中，左右 Alt 都可能触发 Alt+C。niri 不接受 Alt_L 作为组合键的修饰符。示例通过 XKB 的 lv3:ralt_switch 把右 Alt 映射为 AltGr，左 Alt 保持 Mod1。此改动也影响其他应用的右 Alt 快捷键。若右 Alt 原本已是 AltGr，可保留原设置。
- Candy 不监听录音键。听写程序需能收到物理右 Alt 的按键事件。如果它监听的是映射后的 Alt_R 键符，需在实际桌面核对兼容性。
- 窗口规则只对 Candy 速记和连接服务器窗口启用浮动。重复运行启动器唤起已运行的窗口。
- 首次连接只保存服务器地址。试用后可在设置中开启 XDG 自启动。niri 可额外使用示例的后台启动命令。未开启自启动时，带 --background 的启动命令会直接退出。

```bash
niri validate --config desktop/niri.kdl
```

## 使用

| 操作 | 结果 |
| --- | --- |
| 左 Alt+C | 呼出并聚焦速记 |
| Shift+Enter | 进入备注末尾，或返回标题原位置 |
| Enter、Ctrl+Enter | 创建后分别收起、继续输入 |
| ↓、↑ | 从输入框进入列表并移动 |
| →、← | 展开、折叠所选项 |
| 空格 | 勾选所选项，可撤销 |
| Ctrl+F | 搜索标题与备注，包含已完成任务 |
| 点击标题 | 在默认浏览器中打开详情，浏览器独立登录 |
| Esc | 从编辑或搜索返回，或收起窗口 |

默认显示 T1 未完成顶层项数。设置中的 T1 + T2 按两组分别计数。橙点表示还有待同步更改。关闭窗口保留程序，彻底退出用托盘菜单。离线创建、查看、勾选在本机生效。跨任务合并依赖服务端事务，需联网并先完成同步。

## 验收

在临时数据库与独立测试会话中运行。先安装 server 和 web 依赖并构建网页。设置 CANDY_CHROMIUM_BIN 和 CANDY_ELECTRON_BIN 指向本地可执行文件。桌面测试需要 X11 或 Xvfb，使用临时应用配置并打印截图目录。

```bash
pnpm --dir server test
pnpm --dir web test:capture
pnpm --dir web test:e2e
pnpm --dir web test:desktop
```

真实 niri 会话还需核对浮窗首次出现的位置、左 Alt+C 唤起、右 Alt 听写与粘贴、关闭后焦点返回原应用、Noctalia 托盘数值及登录自启动。虚拟显示器测试不覆盖这些系统行为。
