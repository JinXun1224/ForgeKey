# shellcheck disable=SC2034
SKIPUNZIP=1

SONAME="Oh My Keymint"
SUPPORTED_ABIS="arm64 arm64-v8a"
MIN_SDK=33

if [ "$BOOTMODE" ] && [ "$KSU" ]; then
  ui_print "- Installing from KernelSU app"
  ui_print "- KernelSU version: $KSU_KERNEL_VER_CODE (kernel) + $KSU_VER_CODE (ksud)"
  if [ "$(which magisk)" ]; then
    ui_print "*********************************************************"
    ui_print "! Multiple root implementation is NOT supported!"
    ui_print "! Please uninstall Magisk before installing Oh My Keymint"
    abort    "*********************************************************"
  fi
elif [ "$BOOTMODE" ] && [ "$MAGISK_VER_CODE" ]; then
  ui_print "- Installing from Magisk app"
else
  ui_print "*********************************************************"
  ui_print "! Install from recovery is not supported"
  ui_print "! Please install from KernelSU or Magisk app"
  abort    "*********************************************************"
fi

VERSION=$(grep_prop version "${TMPDIR}/module.prop")
ui_print "- Installing $SONAME $VERSION"

# check architecture
support=false
for abi in $SUPPORTED_ABIS
do
  if [ "$ARCH" == "$abi" ]; then
    support=true
  fi
done
if [ "$support" == "false" ]; then
  abort "! Unsupported platform: $ARCH"
else
  ui_print "- Device platform: $ARCH"
fi

# check android
if [ "$API" -lt $MIN_SDK ]; then
  ui_print "! Unsupported sdk: $API"
  abort "! Minimal supported sdk is $MIN_SDK"
else
  ui_print "- Device sdk: $API"
fi

ui_print "- Extracting verify.sh"
unzip -o "$ZIPFILE" 'verify.sh' -d "$TMPDIR" >&2
if [ ! -f "$TMPDIR/verify.sh" ]; then
  ui_print "*********************************************************"
  ui_print "! Unable to extract verify.sh!"
  ui_print "! This zip may be corrupted, please try downloading again"
  abort    "*********************************************************"
fi
. "$TMPDIR/verify.sh"
extract "$ZIPFILE" 'customize.sh'  "$TMPDIR/.vunzip"
extract "$ZIPFILE" 'verify.sh'     "$TMPDIR/.vunzip"

ui_print "- Extracting module files"
extract "$ZIPFILE" 'module.prop'     "$MODPATH"
extract "$ZIPFILE" 'post-fs-data.sh' "$MODPATH"
extract "$ZIPFILE" 'service.sh'      "$MODPATH"
extract "$ZIPFILE" 'uninstall.sh'    "$MODPATH"
extract "$ZIPFILE" 'sepolicy.rule'   "$MODPATH"
extract "$ZIPFILE" 'daemon'          "$MODPATH"
extract "$ZIPFILE" 'daemon-injector' "$MODPATH"
extract "$ZIPFILE" 'injector.toml'   "$MODPATH"
extract "$ZIPFILE" 'keybox.xml'      "$MODPATH"

# StrongBox feature mask payload: bind-mounted at boot only when the panel flag
# exists. Harmless when unused.
extract "$ZIPFILE" 'strongbox-mask.xml' "$MODPATH"
chmod 644 "$MODPATH/strongbox-mask.xml"

# omkctl is a diagnostics tool, not part of the boot path: install it when the
# package carries it, and never fail the installation because of it.
if unzip -l "$ZIPFILE" 2>/dev/null | grep -Eq ' omkctl$'; then
  extract "$ZIPFILE" 'omkctl' "$MODPATH"
  chmod 755 "$MODPATH/omkctl"
fi

chmod 755 "$MODPATH/daemon" "$MODPATH/daemon-injector" \
  "$MODPATH/post-fs-data.sh" "$MODPATH/service.sh" "$MODPATH/uninstall.sh"


if [ "$ARCH" = "x64" ] || [ "$ARCH" = "x86_64" ]; then
  ui_print "- Using packaged x64 binaries"
  BINDIR="$MODPATH/libs/x86_64"
  extract "$ZIPFILE" 'libs/x86_64/keymint' "$MODPATH"
  extract "$ZIPFILE" 'libs/x86_64/inject'  "$MODPATH"
  if unzip -l "$ZIPFILE" 2>/dev/null | grep -Eq ' libs/x86_64/omkctl$'; then
    extract "$ZIPFILE" 'libs/x86_64/omkctl' "$MODPATH"
  fi
elif [ "$ARCH" = "arm64" ] || [ "$ARCH" = "arm64-v8a" ]; then
  ui_print "- Using packaged arm64 binaries"
  BINDIR="$MODPATH/libs/arm64-v8a"
  extract "$ZIPFILE" 'libs/arm64-v8a/keymint' "$MODPATH"
  extract "$ZIPFILE" 'libs/arm64-v8a/inject'  "$MODPATH"
  if unzip -l "$ZIPFILE" 2>/dev/null | grep -Eq ' libs/arm64-v8a/omkctl$'; then
    extract "$ZIPFILE" 'libs/arm64-v8a/omkctl' "$MODPATH"
  fi
else
  abort "! Unsupported platform: $ARCH"
fi

[ -f "$BINDIR/keymint" ] || abort "! Missing $BINDIR/keymint"
[ -f "$BINDIR/inject" ] || abort "! Missing $BINDIR/inject"
chmod 755 "$BINDIR/keymint" "$BINDIR/inject"
[ -f "$BINDIR/omkctl" ] && chmod 755 "$BINDIR/omkctl"

# --- Keymint Panel (built-in WebUI, not a separate module) ---
ui_print "- Extracting panel files"
unzip -o "$ZIPFILE" 'webroot/*' -d "$MODPATH" >&2
unzip -o "$ZIPFILE" 'action.sh' -d "$MODPATH" >&2
unzip -o "$ZIPFILE" 'common/omkctl' -d "$MODPATH" >&2
[ -f "$MODPATH/webroot/index.html" ] || abort "! Missing webroot/index.html"
[ -f "$MODPATH/common/omkctl" ] || abort "! Missing common/omkctl"
chmod 755 "$MODPATH/action.sh" "$MODPATH/common/omkctl"
chmod -R 755 "$MODPATH/webroot"

PANEL_STATE=/data/adb/keymint_panel
mkdir -p "$PANEL_STATE/backups"
chmod 0700 "$PANEL_STATE" "$PANEL_STATE/backups" 2>/dev/null
chown 0:0 "$PANEL_STATE" "$PANEL_STATE/backups" 2>/dev/null
rm -f /data/adb/service.d/keymint_panel.sh 2>/dev/null # old standalone anchor
ui_print "- Panel self-test"
SELFTEST=$(sh "$MODPATH/common/omkctl" selftest 2>&1)
case "$SELFTEST" in
  *"ok=1"*) ui_print "- Panel helper is ready" ;;
  *) ui_print "! Panel self-test failed: $SELFTEST" ;;
esac
ui_print "- Open the panel: module page -> WebUI / Action button"

CONFIG_DIR=/data/adb/omk
mkdir -p "$CONFIG_DIR"
rm -f "$CONFIG_DIR/restart.keymint" "$CONFIG_DIR/restart.injector" "$CONFIG_DIR/restart.all"
rm -f "$CONFIG_DIR/keymint" "$CONFIG_DIR/inject" "$CONFIG_DIR/injector" # clean up old hot-update binaries

if [ ! -e "$CONFIG_DIR/omkdata" ] && [ ! -L "$CONFIG_DIR/omkdata" ]; then
  ln -s /data/misc/keystore/omk "$CONFIG_DIR/omkdata"
fi
