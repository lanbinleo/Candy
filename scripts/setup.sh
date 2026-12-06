#!/usr/bin/env bash
set -euo pipefail
umask 077
cd "$(dirname -- "${BASH_SOURCE[0]}")/.."

if [[ -e .env || -L .env ]]; then
	printf '%s\n' '已有 .env。修改配置后用 docker compose up -d 启动。' >&2
	exit 1
fi

docker compose version >/dev/null
IFS= read -r -s -p '设置 Candy 登录密码：' candy_password
printf '\n' >&2
IFS= read -r -s -p '再输入一次：' candy_confirmation
printf '\n' >&2
if [[ "$candy_password" != "$candy_confirmation" ]]; then
	printf '%s\n' '两次密码不同。' >&2
	exit 1
fi

docker build -t candy:latest .
hash=$(printf '%s\n' "$candy_password" | docker run --rm -i candy:latest node scripts/hash-password.ts --stdin)
unset candy_password candy_confirmation CANDY_PASSWORD_HASH
(
	set -o noclobber
	printf "CANDY_PASSWORD_HASH='%s'\n" "$hash" > .env
)

docker compose up -d --no-build --wait
printf 'Candy 已启动。回环地址为 http://127.0.0.1:%s\n' "${PORT:-3000}"
