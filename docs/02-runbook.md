# Candy 部署手册

Candy 的前端和 API 跑在同一个容器中，SQLite 存在 `candy-data` 命名卷的 `/data/candy.db`。首次安装从仓库根目录运行 `bash scripts/setup.sh`。

## HTTPS 访问

将你的域名指向服务器，在反向代理上终止 TLS，并转发到 `http://127.0.0.1:3000`。反代需要保留请求的 `Host`，设置 `X-Forwarded-Proto: https`。后端用它们验证浏览器写请求的来源。以 Caddy Server 为例。

```caddyfile
candy.example.com {
	reverse_proxy 127.0.0.1:3000
}
```

保持 `CANDY_INSECURE_COOKIE=0` 以启用 Secure cookie。只有 Candy 的入口由可信反代控制，且反代会覆盖客户端提供的转发头时，才设 `CANDY_TRUST_PROXY=1`。Candy 的页面由构建产物提供 CSP，反代应避免追加额外的 CSP 响应头。

## 更新与诊断

```bash
git pull --ff-only
docker compose up -d --build --wait
docker compose ps
curl -fsS http://127.0.0.1:3000/api/health
```

修改 `.env` 后运行 `docker compose up -d --wait`。如果修改了 `PORT`，反代和健康检查地址中的宿主机端口也要一起改。`docker compose logs candy` 可查看启动日志。

## 密码和 Agent Token

通过已启动的容器生成新密码哈希。

```bash
IFS= read -r -s -p '新密码：' candy_password
printf '\n'
printf '%s\n' "$candy_password" | docker compose exec -T candy node scripts/hash-password.ts --stdin
unset candy_password
```

把输出的完整哈希替换到 `.env` 的 `CANDY_PASSWORD_HASH`，保留单引号以避免 `$` 被 Compose 插值。改密码后，已有会话继续有效。

如需接入 Agent，可用 `openssl rand -hex 32` 生成 Token，单引号包住填入 `.env` 的 `CANDY_AGENT_TOKEN`。重建容器使新值生效。Agent 通过 `Authorization: Bearer …` 调用 API。留空则关闭这项功能。

## 数据和备份

- 日常备份可用设置页的 JSON 导出。导入时先预览，再确认替换。
- 日迹升级直接打开原 SQLite 文件，在事务中新增日迹表及模块版本（当前为 2；从 1 升级时只新增 `time_category` 分类表，已有记录不变）。原有任务、会话和待办同步游标继续使用原表。演练或回退时，用 SQLite 在线备份或停服后的一致性副本，避免只复制正在写入的 WAL 数据库主文件。
- 新版 JSON（v2）含任务与日迹。恢复旧版 JSON（v1）只替换任务。保留升级前的 SQLite 一致性备份，可恢复到当时的任务、字段时间戳和会话状态。
- 从 Markdown 迁移时，用 Node 24 运行 `node server/scripts/md-to-backup.ts '/path/to/TODO LIST.md' > backup.json`，再在设置页导入。旧文件未记录完成时间时，已完成项目使用转换时间。
- `docker compose down` 保留任务卷，`docker compose down -v` 会删除任务卷。
