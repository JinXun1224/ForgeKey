#!/system/bin/sh
# Keymint Panel - Action button.
# Prints a short status and opens the WebUI. It never changes ForgeKey
# configuration by itself.

SELF=$0
if command -v readlink >/dev/null 2>&1; then
  RESOLVED=$(readlink -f "$SELF" 2>/dev/null)
  [ -n "$RESOLVED" ] && SELF=$RESOLVED
fi
MODDIR=${SELF%/*}
case "$MODDIR" in
  /*) ;;
  *) MODDIR=$(cd "$MODDIR" 2>/dev/null && pwd) || MODDIR=${SELF%/*} ;;
esac
LAUNCH_ID=oh_my_keymint
HELPER=$MODDIR/common/omkctl
if [ ! -f "$HELPER" ]; then
  for candidate in /data/adb/modules/keymint_panel/common/omkctl; do
    if [ -f "$candidate" ]; then
      HELPER=$candidate
      break
    fi
  done
fi
STATE=/data/adb/keymint_panel
WEBUI_REPO=KOWX712/KsuWebUIStandalone
PATH=/data/adb/magisk:/data/adb/ksu/bin:/data/adb/ap/bin:$PATH

say() { printf '%s\n' "$*"; }

say " "
say "Keymint Panel"
say "--------------------------------"

if [ -x "$HELPER" ] || [ -f "$HELPER" ]; then
  sh "$HELPER" status 2>/dev/null | while IFS='=' read -r key value; do
    case "$key" in
      omk_installed)
        if [ "$value" = "1" ]; then say "  ForgeKey: 已安装"; else say "  ForgeKey: 未安装"; fi
        ;;
      omk_version) [ -n "$value" ] && say "  FMK 版本: $value" ;;
      omk_disabled) [ "$value" = "1" ] && say "  FMK 状态: 已禁用" ;;
      keymint_alive)
        if [ "$value" = "1" ]; then say "  KeyMint 进程: 运行中"; else say "  KeyMint 进程: 未运行"; fi
        ;;
      keystore_pid) [ "$value" != "0" ] && say "  keystore2 PID: $value" ;;
      injected)
        if [ "$value" = "1" ]; then say "  keystore2 注入: 已注入"; else say "  keystore2 注入: 未注入"; fi
        ;;
      keymint_log_bytes) say "  KeyMint 日志: $(( ${value:-0} / 1024 )) KB" ;;
    esac
  done
else
  say "  ! Helper script is missing: $HELPER"
fi

say "--------------------------------"
say " "

launch_ksu_webui() {
  am start -n "io.github.a13e300.ksuwebui/.WebUIActivity" -e id "$LAUNCH_ID" >/dev/null 2>&1
}

launch_mmrl() {
  am start -n "com.dergoogler.mmrl.wx/.ui.activity.webui.WebUIActivity" -e MOD_ID "$LAUNCH_ID" >/dev/null 2>&1 ||
    am start -n "com.dergoogler.mmrl/.ui.activity.webui.WebUIActivity" -e MOD_ID "$LAUNCH_ID" >/dev/null 2>&1
}

download() {
  if command -v curl >/dev/null 2>&1; then
    curl --connect-timeout 10 -Ls "$1"
  elif command -v busybox >/dev/null 2>&1; then
    busybox wget -T 10 --no-check-certificate -qO- "$1"
  elif command -v wget >/dev/null 2>&1; then
    wget -T 10 --no-check-certificate -qO- "$1"
  else
    return 1
  fi
}

open_releases() {
  am start -a android.intent.action.VIEW -d "https://github.com/$WEBUI_REPO/releases" >/dev/null 2>&1
}

install_ksu_webui() {
  say "- 未找到 WebUI 宿主，尝试安装 KSU WebUI Standalone"
  mkdir -p "$STATE/tmp" 2>/dev/null
  apk=$STATE/tmp/ksuwebui.apk
  rm -f "$apk"

  api="https://api.github.com/repos/$WEBUI_REPO/releases/latest"
  json=$(download "$api" 2>/dev/null) || json=
  url=$(printf '%s' "$json" | grep -o '"browser_download_url"[^,]*\.apk"' | head -n 1 | cut -d '"' -f 4)
  if [ -z "$url" ]; then
    say "! 无法获取下载地址（网络或 API 限制）"
    open_releases
    return 1
  fi

  say "- 下载: $url"
  download "$url" > "$apk" 2>/dev/null
  if [ ! -s "$apk" ]; then
    rm -f "$apk"
    say "! 下载失败"
    open_releases
    return 1
  fi

  if pm install -r "$apk" >/dev/null 2>&1; then
    say "- 安装完成"
    rm -f "$apk"
    return 0
  fi

  rm -f "$apk"
  say "! 自动安装失败，请手动安装"
  open_releases
  return 1
}

if command -v pm >/dev/null 2>&1; then
  if pm path io.github.a13e300.ksuwebui >/dev/null 2>&1 && launch_ksu_webui; then
    say "- 已在 KSU WebUI Standalone 中打开"
    exit 0
  fi
  if { pm path com.dergoogler.mmrl.wx >/dev/null 2>&1 || pm path com.dergoogler.mmrl >/dev/null 2>&1; } && launch_mmrl; then
    say "- 已在 MMRL WebUI 中打开"
    exit 0
  fi
else
  say "! pm 不可用，无法启动 WebUI"
  exit 1
fi

if install_ksu_webui; then
  if launch_ksu_webui; then
    say "- 已在 KSU WebUI Standalone 中打开"
    exit 0
  fi
  say "! 安装成功但启动失败，请手动从模块页打开"
  exit 1
fi

say "! 请安装 KSU WebUI Standalone 或 MMRL 后，从模块页打开 WebUI"
say "  也可以在 KernelSU/APatch 管理器里直接点本模块的「打开」按钮"
exit 1