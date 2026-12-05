MODDIR=${0%/*}
TARGET_DIR=/data/misc/keystore/omk
LOG_DIR=$TARGET_DIR/logs
TARGET_KEYBOX=$TARGET_DIR/keybox.xml
TARGET_INJECTOR_CONFIG=$TARGET_DIR/injector.toml
STATE_DIR=/data/adb/omk


mkdir -p "$TARGET_DIR"
chmod 0770 "$TARGET_DIR"
chown 1017:1017 "$TARGET_DIR"

mkdir -p "$LOG_DIR"
chmod 0770 "$LOG_DIR"
chown 1017:1017 "$LOG_DIR"

mkdir -p "$STATE_DIR"
rm -f "$STATE_DIR/keymint-daemon.pid" "$STATE_DIR/injector-daemon.pid"
rm -f "$STATE_DIR/restart.keymint" "$STATE_DIR/restart.injector" "$STATE_DIR/restart.all"

if [ ! -f "$TARGET_KEYBOX" ] && [ -f "$MODDIR/keybox.xml" ]; then
  cp "$MODDIR/keybox.xml" "$TARGET_KEYBOX"
fi

if [ ! -f "$TARGET_INJECTOR_CONFIG" ] && [ -f "$MODDIR/injector.toml" ]; then
  cp "$MODDIR/injector.toml" "$TARGET_INJECTOR_CONFIG"
fi

if [ -f "$TARGET_KEYBOX" ]; then
  chmod 0600 "$TARGET_KEYBOX"
  chown 1017:1017 "$TARGET_KEYBOX"
fi

if [ -f "$TARGET_INJECTOR_CONFIG" ]; then
  chmod 0600 "$TARGET_INJECTOR_CONFIG"
  chown 1017:1017 "$TARGET_INJECTOR_CONFIG"
fi

# Optional: hide the android.hardware.strongbox_keystore system feature.
# The panel only writes a flag file; the actual hiding happens here, once per
# boot, because PackageManager caches the feature list in system_server and no
# runtime call can change it. Bind-mounting an empty permissions XML keeps the
# real /system file untouched and disappears on reboot when the flag is gone.
SB_FLAG=$STATE_DIR/strongbox_feature_mask
SB_PAYLOAD=$MODDIR/strongbox-mask.xml
if [ -f "$SB_FLAG" ] && [ -f "$SB_PAYLOAD" ]; then
  chmod 0644 "$SB_PAYLOAD" 2>/dev/null
  chcon u:object_r:system_file:s0 "$SB_PAYLOAD" 2>/dev/null
  for sb_target in \
    /system/etc/permissions/android.hardware.strongbox_keystore.xml \
    /system_ext/etc/permissions/android.hardware.strongbox_keystore.xml \
    /vendor/etc/permissions/android.hardware.strongbox_keystore.xml \
    /product/etc/permissions/android.hardware.strongbox_keystore.xml; do
    [ -e "$sb_target" ] || continue
    mount -o bind "$SB_PAYLOAD" "$sb_target" 2>/dev/null \
      || nsenter -t 1 -m -- mount -o bind "$SB_PAYLOAD" "$sb_target" 2>/dev/null \
      || echo "strongbox feature mask: bind failed on $sb_target" >&2
  done
fi
