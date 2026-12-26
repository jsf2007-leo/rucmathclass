# 在核实过的班级站 dist 内执行。计时从文件退出当前构建开始。
set -eu
phase=$1
shift
marks=.asset-retirement
if [ "$phase" = prepare ]; then
  mkdir -p "$marks/assets"
  # 验收通过前一直保留上一次的版本信息。重试时，线上可能已经换过首页。
  if [ -f "$marks/previous.json" ]; then
    cat "$marks/previous.json"
  else
    cp health.json "$marks/previous.tmp"
    mv "$marks/previous.tmp" "$marks/previous.json"
  fi
  printf '%s\n' "$@" > "$marks/current"
  # 重新启用的资源在切换首页前取消旧期限。
  for asset do rm -f "$marks/$asset"; done
elif [ "$phase" = retire ]; then
  find assets -type f > "$marks/files"
  while IFS= read -r asset; do
    if grep -Fxq "$asset" "$marks/current"; then continue; fi
    mark="$marks/$asset"
    if [ ! -f "$mark" ]; then
      mkdir -p "${mark%/*}"
      touch "$mark"
    fi
  done < "$marks/files"
  find "$marks/assets" -type f -mmin +10080 > "$marks/expired"
  while IFS= read -r mark; do
    rm -f "${mark#"$marks"/}" "$mark"
  done < "$marks/expired"
elif [ "$phase" = complete ]; then
  rm -f "$marks/previous.json"
else
  exit 1
fi
