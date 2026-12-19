#!/usr/bin/env bash
# Выкладка сборки vk-wrapper на AdminVPS.
#
# Атомарность: новый релиз грузится в /var/www/vk-rel/<timestamp>, затем одним
# mv симлинк /var/www/vk-wrapper переключается на него. Игрок в момент выкладки
# видит либо целиком старый, либо целиком новый билд — полунатянутой смеси и
# 404, как при rm -rf + scp, не бывает. Хешеванные Vite-файлы меняют имена, а
# index.html отдаётся no-store, поэтому переключение заметно сразу.
# Откат: ln -sfn /var/www/vk-rel/<прошлый> + mv -Tf. Храним последние 3 релиза.
set -euo pipefail

KEY="$HOME/.ssh/adminvps_match3_ed25519"
KH="$HOME/.ssh/adminvps_match3_known_hosts"
HOST="root@168.113.171.28"
SSH=(ssh -i "$KEY" -o UserKnownHostsFile="$KH" "$HOST")

cd "$(dirname "$0")/../vk-wrapper"
npm run build

TS="$(date +%Y%m%d-%H%M%S)"
"${SSH[@]}" "mkdir -p /var/www/vk-rel/$TS"
scp -q -i "$KEY" -o UserKnownHostsFile="$KH" -r dist/. "$HOST:/var/www/vk-rel/$TS/"

"${SSH[@]}" "ln -sfn /var/www/vk-rel/$TS /var/www/vk-wrapper.new \
  && mv -Tf /var/www/vk-wrapper.new /var/www/vk-wrapper \
  && ls -t /var/www/vk-rel | tail -n +4 | while read -r d; do rm -rf /var/www/vk-rel/\$d; done"

curl -sf -o /dev/null "https://skaz-sync.168.113.171.28.nip.io/vk-wrapper/" \
  && echo "выложено: $TS" || echo "ВНИМАНИЕ: индекс не отвечает 200 — проверьте симлинк"
