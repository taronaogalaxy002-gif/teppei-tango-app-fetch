#!/usr/bin/env bash
# 育成の木「枯れそう」警告チェッカー
# Supabase の tree_status を見て、4日以上勉強がなく、まだ警告していない人に
# その人の ntfy トピックへプッシュ通知を送る。GitHub Actions から定期実行される。
set -u

SB_URL="https://wwjbmoizsggifehzrvjk.supabase.co"
SB_KEY="sb_publishable_QDRHRGX_0IoQcz17413jEg_qyqwZltY"
WARN_IDLE_SEC=345600   # 4日
NOW=$(date -u +%s)

rows=$(curl -s "$SB_URL/rest/v1/tree_status?select=anon_name,points,last_study,topic,warned_at&topic=not.is.null&last_study=not.is.null" \
  -H "apikey: $SB_KEY" -H "Authorization: Bearer $SB_KEY")

echo "$rows" | jq -c '.[]' | while read -r row; do
  name=$(echo "$row" | jq -r '.anon_name')
  topic=$(echo "$row" | jq -r '.topic')
  last=$(echo "$row" | jq -r '.last_study')
  warned=$(echo "$row" | jq -r '.warned_at // ""')
  last_s=$(date -u -d "$last" +%s)
  idle=$((NOW - last_s))
  if [ "$idle" -lt "$WARN_IDLE_SEC" ]; then
    continue
  fi
  if [ -n "$warned" ]; then
    warned_s=$(date -u -d "$warned" +%s)
    if [ "$warned_s" -ge "$last_s" ]; then
      continue   # この放置期間については警告済み
    fi
  fi
  # ntfy へ JSON で送信（日本語を安全に送るため）
  jq -n --arg topic "$topic" \
        --arg title "🌳 育成の木が枯れそう！" \
        --arg msg "$name さん、4日間勉強がないよ。あと1日以内に勉強しないと木が枯れちゃう！" \
        '{topic: $topic, title: $title, message: $msg, tags: ["warning"], priority: 4}' \
    | curl -s -X POST "https://ntfy.sh" -H "Content-Type: application/json" -d @- > /dev/null
  # 警告済みフラグを立てる
  enc=$(jq -rn --arg n "$name" '$n | @uri')
  now_iso=$(date -u +%Y-%m-%dT%H:%M:%SZ)
  curl -s -X PATCH "$SB_URL/rest/v1/tree_status?anon_name=eq.$enc" \
    -H "apikey: $SB_KEY" -H "Authorization: Bearer $SB_KEY" \
    -H "Content-Type: application/json" \
    -d "{\"warned_at\": \"$now_iso\"}" > /dev/null
  echo "warned: $name (idle ${idle}s)"
done

echo "done"
