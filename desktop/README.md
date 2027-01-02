# Linux 桌面速记

桌面版用 Rust、GTK 3 和 WebKitGTK 4.1 载入本地 SvelteKit 速记页面。窗口为 500 × 350，使用系统输入法和托盘。已运行时，启动器直接连接当前用户的 Unix 套接字，复用常驻窗口。登录、速记和任务同步走当前 Candy 服务器。先更新服务端，再启用包含时分和备注的新客户端。原有 SQLite 数据启动时自动补充可空字段。

旧账号仍可只输入密码。新成员输入用户名和密码，首次使用前应在网页完成邀请注册。清单、草稿和离线队列按服务器和账号分别保存。设置中的「跟随系统」监听桌面门户的外观变更信号，切换深浅色保留未提交的草稿。手动指定浅色或深色优先。

## NixOS 本地构建

在项目根目录使用 Node 24、pnpm 11 和带 GTK 3、WebKitGTK 4.1 的 nixpkgs。先构建静态网页，随后把桌面程序及网页放入同一 Nix 包。

```bash
pnpm --dir web install --frozen-lockfile
pnpm --dir web build
mkdir -p desktop/build
nix-build desktop -o desktop/build/candy
./desktop/build/candy/bin/candy-capture
```

从 Electron 迁移时只沿用服务器地址。先确认旧版已同步并退出。未提交草稿和待发送队列仍留在旧配置中。新版使用独立的 Cookie 和数据目录，首次打开需要正常登录一次。全新安装先填写站点根地址。远程站点使用 HTTPS，本机回环可用 HTTP。切换服务器保留各自的本地队列。若旧服务器还有待同步记录，切回旧地址即可继续同步。不要在有待同步内容时清除应用数据。

默认按 Cargo.lock 构建。若需要使用本机已获取的 Cargo 缓存，可先在 desktop 目录执行以下命令。临时依赖和编译文件不入库。

```bash
cargo vendor --locked build/vendor > build/vendor.config
cp Cargo.lock build/vendor/Cargo.lock
```

修改依赖后重新生成临时依赖，或在构建时传入 `--arg vendor null` 改用 Nix 获取锁定依赖。

## niri 和左右 Alt

试用时在项目根目录运行 `bash desktop/try-niri.sh`。该命令以现有配置为基础在当前会话临时加载浮窗和快捷键，启动路径指向上述构建产物。不会修改 Home Manager 源文件，不会启用自动启动。运行 `bash desktop/try-niri.sh --restore` 可恢复原配置。重新登录后可再次执行试用命令。

长期使用时，可把桌面包加入 Home Manager 的用户环境，并把下面的配置合并到 niri 的源文件。不在 PATH 中时请使用启动器的绝对路径。

[示例配置](niri.kdl)含三个独立部分。按需并入已有设置，保留已有键盘布局和 XKB 选项。不要覆盖整份配置。

- 默认键盘布局中，左右 Alt 都可能触发 Alt+C。niri 不接受 Alt_L 作为组合键的修饰符。示例通过 XKB 的 lv3:ralt_switch 把右 Alt 映射为 AltGr，左 Alt 保持 Mod1。此改动也影响其他应用的右 Alt 快捷键。若右 Alt 原本已是 AltGr，可保留原设置。
- Candy 不监听录音键。听写程序需能收到物理右 Alt 的按键事件。如果它监听的是映射后的 Alt_R 键符，需在实际桌面核对兼容性。
- 窗口规则按 `candy-capture` 应用 ID 匹配，只对本应用启用浮动。重复运行启动器唤起已运行的窗口。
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
| Esc | 直接收起浮窗，按本地设置保留未提交的草稿 |

速记输入框和底栏固定，任务与设置独立滚动。滚动条可切换糖果粉、柔灰和系统样式。默认显示 T1 未完成顶层项数。设置中的 T1 + T2 按两组分别计数。橙点表示还有待同步更改。关闭窗口保留程序，彻底退出用托盘菜单。离线创建、查看、勾选在本机生效。跨任务合并依赖服务端事务，需联网并先完成同步。

## 验收

在临时数据库与独立测试会话中运行。先安装 server 和 web 依赖并构建网页。原生测试使用单独开启 automation 功能的二进制文件，正式包不会启用 WebDriver。PATH 中需有 WebKitWebDriver（4.1）、Xvfb、xdotool、dbus-daemon、dbus-send。CANDY_WEBKIT_DRIVER 可指定 WebKitWebDriver 的绝对路径。设置 CANDY_CHROMIUM_BIN 可额外核对 Web 和手机界面。

```bash
pnpm --dir server test
pnpm --dir web test:capture
pnpm --dir web test:e2e
nix-build desktop --arg automation true -o desktop/build/rust-test
CANDY_DESKTOP_BIN="$PWD/desktop/build/rust-test/bin/candy-capture" pnpm --dir web test:desktop
```

真实 niri 会话还需核对浮窗首次出现的位置、左 Alt+C 唤起、右 Alt 听写与粘贴、关闭后焦点返回原应用、Noctalia 托盘数值及登录自启动。虚拟显示器测试不覆盖这些系统行为。

主题回归可将环境变量 `CANDY_DBUS_PYTHON` 指向安装了 dbus-python 和 PyGObject 的 Python，再运行桌面端到端测试。测试在专用会话总线上模拟桌面门户切换深浅色，并检查输入草稿。
