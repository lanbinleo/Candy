#!/usr/bin/env bash
# 在 Candy 部署目录通过交互式 SSH 执行。
set -euo pipefail
set +x
umask 077
cd "$(dirname -- "$0")/.."
test -f .env
test -f docker-compose.yml
unset DEEPSEEK_API_KEY
IFS= read -rs -p 'DeepSeek API Key（输入隐藏，回车生效）: ' candy_key
printf '\n'
if [[ ! "$candy_key" =~ ^[a-zA-Z0-9._-]+$ ]]; then
    echo '密钥为空或含有异常字符，请检查后重试。' >&2
    exit 1
fi
exec 9>.env.lock
flock -n 9 || { echo '另一次配置正在进行中。' >&2; exit 1; }
stage=$(mktemp -d ./.key-update.XXXXXX)
trap 'rm -f "$stage/next" "$stage/previous"; rmdir "$stage"' EXIT
cp .env "$stage/previous"
awk '!/^[[:space:]]*(export[[:space:]]+)?DEEPSEEK_API_KEY[[:space:]]*=/' .env > "$stage/next"
printf "DEEPSEEK_API_KEY='%s'\n" "$candy_key" >> "$stage/next"
unset candy_key
chmod 600 "$stage/next"
docker compose --env-file "$stage/next" config --quiet
mv -f "$stage/next" .env
if docker compose up -d --no-build --wait candy &&
    docker compose exec -T candy node -e 'process.exit(process.env.DEEPSEEK_API_KEY ? 0 : 1)'; then
    echo 'Candy 已加载密钥，服务健康。刷新清单即可录音。'
else
    echo '启动或加载密钥失败，正在恢复原配置。' >&2
    mv -f "$stage/previous" .env
    docker compose up -d --no-build --wait candy
    exit 1
fi
