/* Trust / device / intercept configuration page. */
(function (root) {
  'use strict';
  var KP = (root.KP = root.KP || {});
  KP.views = KP.views || {};

  var V = { revealed: Object.create(null), open: Object.create(null), page: null };

  var INTERCEPT_LABELS = {
    get_security_level: ['获取安全级别', 'Security level handle'],
    get_key_entry: ['获取密钥条目', 'Key entry'],
    update_subcomponent: ['更新证书链', 'Update subcomponent'],
    list_entries: ['列出密钥', 'List entries'],
    delete_key: ['删除密钥', 'Delete key'],
    grant: ['授予密钥访问', 'Grant access'],
    ungrant: ['取消密钥访问', 'Ungrant access'],
    get_number_of_entries: ['密钥计数', 'Count entries'],
    list_entries_batched: ['分页列出密钥', 'Batched list'],
    get_supplementary_attestation_info: ['补充证明信息', 'Supplementary attestation']
  };

  function modelOf(ctx, file) {
    var store = ctx.store.get();
    return file === 'config' ? store.config : store.injector;
  }

  function getPath(ctx, file, section, key) {
    var model = modelOf(ctx, file);
    if (!section) return model[key];
    return model[section] ? model[section][key] : undefined;
  }

  function setPath(model, section, key, value) {
    if (!section) model[key] = value;
    else if (model[section]) model[section][key] = value;
  }

  function card(id, icon, title, subtitle, body, extraClass) {
    var ui = KP.ui;
    var open = V.open[id] !== false;
    return (
      '<section class="card collapsible' +
      (open ? ' open' : '') +
      (extraClass ? ' ' + extraClass : '') +
      '" data-card="' +
      id +
      '">' +
      '<button class="card-head" data-collapse="' +
      id +
      '" type="button">' +
      '<span class="card-head-icon">' +
      ui.icon(icon) +
      '</span>' +
      '<span class="card-head-text"><span class="card-title">' +
      ui.esc(title) +
      '</span>' +
      (subtitle ? '<span class="hint">' + ui.esc(subtitle) + '</span>' : '') +
      '</span>' +
      '<span class="chev">' +
      ui.icon('chevron') +
      '</span></button>' +
      '<div class="card-body">' +
      body +
      '</div></section>'
    );
  }

  function badge(text) {
    return text ? '<span class="badge">' + KP.ui.esc(text) + '</span>' : '';
  }

  function textField(opts) {
    var ui = KP.ui;
    var id = 'f-' + opts.file + '-' + (opts.section || 'root') + '-' + opts.key;
    var inputType = opts.sensitive && !V.revealed[id] ? 'password' : 'text';
    return (
      '<div class="field" data-field-wrap="' +
      id +
      '">' +
      '<div class="field-head"><label class="field-label" for="' +
      id +
      '">' +
      ui.esc(opts.label) +
      badge(opts.badge) +
      '</label>' +
      (opts.sensitive
        ? '<button class="icon-btn tiny" type="button" data-reveal="' + id + '" aria-label="reveal">' + ui.icon('eye') + '</button>'
        : '') +
      '</div>' +
      (opts.hint ? '<div class="hint">' + ui.esc(opts.hint) + '</div>' : '') +
      '<input class="input" id="' +
      id +
      '" type="' +
      inputType +
      '" spellcheck="false" autocomplete="off" value="' +
      ui.esc(opts.value == null ? '' : opts.value) +
      '" placeholder="' +
      ui.esc(opts.placeholder || '') +
      '" data-file="' +
      opts.file +
      '" data-section="' +
      (opts.section || '') +
      '" data-key="' +
      opts.key +
      '" data-kind="text"' +
      (opts.quick ? ' data-quick="' + opts.quick + '"' : '') +
      '>' +
      (opts.quick
        ? '<div class="quick-row">' +
          '<button type="button" class="chip-btn" data-quick-set="auto">auto</button>' +
          '<button type="button" class="chip-btn" data-quick-set="latest">latest</button>' +
          '<button type="button" class="chip-btn" data-quick-set="today">' +
          t('本月 05 日', '05 this month') +
          '</button></div>'
        : '') +
      '<div class="field-error" hidden></div>' +
      '</div>'
    );
  }

  function selectField(opts) {
    var ui = KP.ui;
    var id = 'f-' + opts.file + '-' + (opts.section || 'root') + '-' + opts.key;
    return (
      '<div class="field">' +
      '<div class="field-head"><label class="field-label" for="' +
      id +
      '">' +
      ui.esc(opts.label) +
      badge(opts.badge) +
      '</label></div>' +
      (opts.hint ? '<div class="hint">' + ui.esc(opts.hint) + '</div>' : '') +
      '<select class="input select" id="' +
      id +
      '" data-file="' +
      opts.file +
      '" data-section="' +
      (opts.section || '') +
      '" data-key="' +
      opts.key +
      '" data-kind="select">' +
      opts.options
        .map(function (value) {
          return (
            '<option value="' +
            ui.esc(value) +
            '"' +
            (String(opts.value) === String(value) ? ' selected' : '') +
            '>' +
            ui.esc(value) +
            '</option>'
          );
        })
        .join('') +
      '</select></div>'
    );
  }

  function switchField(opts) {
    var ui = KP.ui;
    var id = 'f-' + opts.file + '-' + (opts.section || 'root') + '-' + opts.key;
    return (
      '<div class="switch-row' +
      (opts.danger ? ' switch-warn' : '') +
      '">' +
      '<div class="switch-main"><div class="row-title">' +
      ui.esc(opts.label) +
      badge(opts.badge) +
      '</div>' +
      (opts.hint ? '<div class="hint">' + ui.esc(opts.hint) + '</div>' : '') +
      '</div>' +
      '<button class="switch" type="button" role="switch" aria-checked="' +
      (opts.value ? 'true' : 'false') +
      '" data-file="' +
      opts.file +
      '" data-section="' +
      (opts.section || '') +
      '" data-key="' +
      opts.key +
      '" data-kind="bool"><span class="knob"></span></button></div>'
    );
  }

  function trustCard(ctx) {
    var trust = modelOf(ctx, 'config').trust;
    var body =
      textField({
        file: 'config',
        section: 'trust',
        key: 'os_version',
        label: t('Android 主版本', 'Android major version'),
        hint: t('auto 在每次 KeyMint 启动时读取实际版本；也可写 0-99 的固定值。', 'auto reads the real version at each KeyMint start; or pin a value from 0-99.'),
        value: trust.os_version,
        placeholder: 'auto',
        badge: t('需重启 KeyMint', 'restart')
      }) +
      textField({
        file: 'config',
        section: 'trust',
        key: 'security_patch',
        label: t('系统安全补丁', 'Security patch'),
        hint: t('auto / latest / YYYY-MM-DD。auto 读取系统属性，latest 使用本月 5 日。', 'auto / latest / YYYY-MM-DD. auto reads the system property; latest uses the 5th of this month.'),
        value: trust.security_patch,
        placeholder: 'auto',
        quick: 'patch'
      }) +
      textField({
        file: 'config',
        section: 'trust',
        key: 'os_patchlevel',
        label: t('KeyMint 补丁级别', 'OS patch level'),
        hint: t('auto 跟随系统安全补丁；也可写 latest 或日期。', 'auto follows the security patch; latest or a date also works.'),
        value: trust.os_patchlevel,
        placeholder: 'auto',
        quick: 'patch'
      }) +
      textField({
        file: 'config',
        section: 'trust',
        key: 'vendor_patchlevel',
        label: t('厂商补丁级别', 'Vendor patch level'),
        hint: t('auto 先读 ro.vendor.build.security_patch，再回退到系统补丁。', 'auto reads ro.vendor.build.security_patch, then falls back to the OS patch.'),
        value: trust.vendor_patchlevel,
        placeholder: 'auto',
        quick: 'patch'
      }) +
      textField({
        file: 'config',
        section: 'trust',
        key: 'boot_patchlevel',
        label: t('启动补丁级别', 'Boot patch level'),
        hint: t('auto 读取 vbmeta/boot 镜像；也可写日期或十进制 u32。', 'auto reads vbmeta/boot metadata; a date or decimal u32 is also accepted.'),
        value: trust.boot_patchlevel,
        placeholder: 'auto',
        quick: 'patch'
      }) +
      textField({
        file: 'config',
        section: 'trust',
        key: 'vb_key',
        label: 'vbmeta public key digest',
        hint: t('auto / random / 64 位十六进制。random 每次启动都会变化。', 'auto / random / 64 hex chars. random changes on every start.'),
        value: trust.vb_key,
        placeholder: 'auto',
        badge: t('需重启 KeyMint', 'restart')
      }) +
      textField({
        file: 'config',
        section: 'trust',
        key: 'vb_hash',
        label: 'vbmeta hash',
        hint: t('auto / random / 64 位十六进制。从 random 改回 auto 需要重启设备。', 'auto / random / 64 hex chars. Switching random back to auto needs a device reboot.'),
        value: trust.vb_hash,
        placeholder: 'auto',
        badge: t('需重启 KeyMint', 'restart')
      }) +
      switchField({
        file: 'config',
        section: 'trust',
        key: 'verified_boot_state',
        label: t('报告「已验证启动」', 'Report verified boot'),
        value: trust.verified_boot_state,
        badge: t('需重启 KeyMint', 'restart')
      }) +
      switchField({
        file: 'config',
        section: 'trust',
        key: 'device_locked',
        label: t('报告「Bootloader 已锁定」', 'Report locked bootloader'),
        value: trust.device_locked,
        badge: t('需重启 KeyMint', 'restart')
      });
    return card('trust', 'shield', t('信任参数', 'Trust profile'), t('仅影响证书里报告的值，不修复硬件或撤销状态。', 'Only changes reported values; it does not fix hardware or revocation.'), body);
  }

  function deviceCard(ctx) {
    var device = modelOf(ctx, 'config').device;
    var body =
      '<div class="grid two">' +
      textField({ file: 'config', section: 'device', key: 'brand', label: t('品牌 brand', 'brand'), value: device.brand, badge: t('需重启', 'restart') }) +
      textField({ file: 'config', section: 'device', key: 'device', label: t('设备代号 device', 'device'), value: device.device, badge: t('需重启', 'restart') }) +
      textField({ file: 'config', section: 'device', key: 'product', label: t('产品名 product', 'product'), value: device.product, badge: t('需重启', 'restart') }) +
      textField({ file: 'config', section: 'device', key: 'manufacturer', label: t('制造商', 'manufacturer'), value: device.manufacturer, badge: t('需重启', 'restart') }) +
      textField({ file: 'config', section: 'device', key: 'model', label: t('型号 model', 'model'), value: device.model, badge: t('需重启', 'restart') }) +
      textField({ file: 'config', section: 'device', key: 'serial', label: t('序列号', 'Serial'), value: device.serial, sensitive: true, badge: t('需重启', 'restart') }) +
      '</div>' +
      switchField({
        file: 'config',
        section: 'device',
        key: 'overrideTelephonyProperties',
        label: t('固定电话标识', 'Pin telephony IDs'),
        hint: t('关闭时空的 IMEI/MEID 会尝试从系统补齐；开启后完全按下面填写。', 'When off, empty IMEI/MEID are discovered from the system; when on, the values below are used as-is.'),
        value: device.overrideTelephonyProperties
      }) +
      '<div class="grid three">' +
      textField({ file: 'config', section: 'device', key: 'imei', label: 'IMEI', value: device.imei, sensitive: true, placeholder: t('留空自动发现', 'empty = auto') }) +
      textField({ file: 'config', section: 'device', key: 'imei2', label: 'IMEI2', value: device.imei2, sensitive: true, placeholder: t('可留空', 'may be empty') }) +
      textField({ file: 'config', section: 'device', key: 'meid', label: 'MEID', value: device.meid, sensitive: true, placeholder: t('可留空', 'may be empty') }) +
      '</div>' +
      '<div class="row-actions"><button class="btn small ghost" type="button" data-act="fill-device">' +
      KP.ui.icon('download') +
      t('用系统属性填入', 'Fill from system') +
      '</button></div>' +
      '<div class="note">' +
      KP.ui.icon('lock') +
      '<div>' +
      t('这些是设备标识，属于隐私数据；面板只在本机读写，不会上传。', 'These are device identifiers and private data. The panel reads and writes them locally only.') +
      '</div></div>';
    return card('device', 'eye', t('设备标识', 'Device identity'), t('仅在应用请求 attestation ID 时使用。', 'Used only when an app requests attestation IDs.'), body);
  }

  function interceptCard(ctx) {
    var intercept = modelOf(ctx, 'injector').intercept;
    var on = Object.keys(intercept).filter(function (key) {
      return intercept[key];
    }).length;
    var body =
      '<div class="row-actions between"><span class="hint" id="intercept-count">' +
      t('已开启 ', 'Enabled ') +
      on +
      ' / 10</span>' +
      '<span class="row-actions">' +
      '<button class="btn small ghost" type="button" data-act="intercept-all" data-value="1">' +
      t('全部开启', 'All on') +
      '</button>' +
      '<button class="btn small ghost" type="button" data-act="intercept-all" data-value="0">' +
      t('全部关闭', 'All off') +
      '</button></span></div>' +
      KP.store.INTERCEPT_KEYS.map(function (key) {
        var labels = INTERCEPT_LABELS[key] || [key, key];
        return switchField({
          file: 'injector',
          section: 'intercept',
          key: key,
          label: t(labels[0], labels[1]),
          value: intercept[key] !== false,
          hint: t('关闭后该操作交给 System，可能与 OMK 状态不一致。', 'When off, this operation goes to System and may diverge from OMK state.')
        });
      }).join('');
    return card('intercept', 'list', t('拦截操作', 'Intercepted operations'), t('正常使用建议全部开启。', 'Keep all enabled for normal use.'), body, '');
  }


  var DELAY_ROWS = [
    ['ta_operation_delay_ms', 'createOperation / updateAad / update / finish / abort', 'TA 操作延迟', 'Operation delay'],
    ['ta_generation_delay_ms', 'generateKey（含重试）', '密钥生成延迟', 'Generation delay'],
    ['ta_control_delay_ms', 'getHardwareInfo / addRngEntropy / deleteKey / earlyBootEnded', '控制类调用延迟', 'Control delay']
  ];

  function pairInputs(file, key, pair) {
    var ui = KP.ui;
    return (
      '<div class="pair-row" data-pair="' + key + '">' +
      '<input class="input" type="number" inputmode="numeric" min="0" max="250" step="1" value="' +
      ui.esc(pair[0]) +
      '" data-kind="delay" data-file="' + file + '" data-section="main" data-key="' + key + '" data-slot="0" aria-label="min">' +
      '<span class="pair-sep">~</span>' +
      '<input class="input" type="number" inputmode="numeric" min="0" max="250" step="1" value="' +
      ui.esc(pair[1]) +
      '" data-kind="delay" data-file="' + file + '" data-section="main" data-key="' + key + '" data-slot="1" aria-label="max">' +
      '</div>'
    );
  }

  function delayCard(ctx) {
    var model = modelOf(ctx, 'config');
    var body = DELAY_ROWS.map(function (row) {
      var pair = model.main[row[0]] || [0, 0];
      return (
        '<div class="field" data-field-wrap="pair-' + row[0] + '">' +
        '<div class="field-head"><label class="field-label">' +
        KP.ui.esc(t(row[2], row[3])) +
        badge(t('需重启 KeyMint', 'restart')) +
        '</label></div>' +
        '<div class="hint mono">' + KP.ui.esc(row[1]) + '</div>' +
        pairInputs('config', row[0], pair) +
        '<div class="field-error" hidden></div>' +
        '</div>'
      );
    }).join('');
    body +=
      '<div class="note">' + KP.ui.icon('clock') + '<div>' +
      t(
        '单位为毫秒，取值 0–250，最小值不得大于最大值；[0, 0] 关闭该档延迟。软件后端比 TEE 快得多，这几档随机等待只是为了掩盖延迟差，不提供任何硬件安全性，也不会让检测器认可设备。',
        'Milliseconds, 0–250, minimum must not exceed maximum; [0, 0] disables that tier. A software backend answers much faster than a TEE, so these random waits only blur the latency gap; they add no hardware security and cannot make a detector accept the device.'
      ) +
      '</div></div>';
    return card('delays', 'clock', t('时序延迟', 'Timing delays'), t('三档随机等待，伪装 TEE 响应时间', 'Three random wait ranges that imitate TEE timing'), body);
  }

  function appPatchCard(ctx) {
    var model = modelOf(ctx, 'config');
    var rows = (model.app_patch_levels || [])
      .map(function (profile, index) {
        return (
          '<div class="profile-row" data-profile-row data-index="' + index + '">' +
          '<div class="profile-head">' +
          '<input class="input mono" data-kind="profile" data-slot="target" value="' + KP.ui.esc(profile.target) + '" placeholder="com.example.app 或 com.example.app@0" spellcheck="false">' +
          '<button class="icon-btn tiny" type="button" data-act="profile-del" data-index="' + index + '" aria-label="remove">' + KP.ui.icon('trash') + '</button>' +
          '</div>' +
          '<div class="profile-grid">' +
          ['os', 'vendor', 'boot'].map(function (slot) {
            return (
              '<label class="profile-cell"><span>' + slot + '</span>' +
              '<input class="input mono" data-kind="profile" data-slot="' + slot + '" value="' + KP.ui.esc(profile[slot] || '') + '" placeholder="auto" spellcheck="false"></label>'
            );
          }).join('') +
          '</div>' +
          '<div class="field-error" hidden></div>' +
          '</div>'
        );
      })
      .join('');
    var body =
      (rows || '<div class="hint">' + t('还没有按应用覆盖，使用设备级补丁级别。', 'No per-app override; device-wide patch levels are used.') + '</div>') +
      '<button class="btn small" type="button" data-act="profile-add" style="margin-top:10px">' + KP.ui.icon('plus') + t('添加应用覆盖', 'Add app override') + '</button>' +
      '<div class="note">' + KP.ui.icon('info') + '<div>' +
      t(
        '键为包名或 包名@用户ID（带 @ 的优先）。值填 auto、YYYY-MM-DD，boot 还可填十进制 u32。只对带 ATTESTATION_CHALLENGE 的生成生效，普通生成仍用设备级值；同一 UID 的两个包解析出不同配置会报错。需重启 KeyMint。',
        'Key is a package or package@user (the @ form wins). Values are auto, YYYY-MM-DD, or a decimal u32 for boot. Only key generation that asks for an attestation record is affected; plain generation keeps the device-wide values. Two packages of a shared UID with different profiles is an error. Restart KeyMint to apply.'
      ) +
      '</div></div>';
    return card('apppatch', 'sliders', t('每应用补丁级别', 'Per-app patch levels'), t('按包名改写 attestation 里的补丁级别', 'Rewrite attestation patch levels per package'), body);
  }

  function strongboxSwitch(ctx) {
    var model = modelOf(ctx, 'config');
    return switchField({
      file: 'config',
      section: 'main',
      key: 'mask_strongbox_feature',
      label: t('掩蔽 StrongBox 安全级别', 'Mask the StrongBox security level'),
      hint: t(
        '开启后 OMK 不再提供 StrongBox 级别（级别查询返回 HARDWARE_TYPE_UNAVAILABLE），适合真机 StrongBox 缺失或没有独立 StrongBox keybox 的设备。它不修改系统 feature 列表（那部分需要 Zygisk 组件，本模块未做），不影响未被 scoop 的调用方；已存在的 StrongBox 密钥会暂时不可用。需重启 KeyMint。',
        'When on, OMK stops serving the StrongBox level (level lookups return HARDWARE_TYPE_UNAVAILABLE), for devices whose StrongBox is missing or has no separate keybox. It does not touch the system feature list (that half needs a Zygisk component this module does not ship) and leaves unscooped callers alone; existing StrongBox keys become unreachable. Restart KeyMint to apply.'
      ),
      value: model.main.mask_strongbox_feature,
      badge: t('需重启 KeyMint', 'restart')
    });
  }


  function strongboxFeatureRow(ctx) {
    var ui = KP.ui;
    var status = ctx.store.get().status || {};
    var flag = status.strongbox_feature_flag === '1';
    var mounted = status.strongbox_feature_mounted === '1';
    var targets = Number(status.strongbox_feature_targets || 0);
    var state;
    if (targets === 0) {
      state = t('系统里找不到 android.hardware.strongbox_keystore 的 feature XML，没有可掩蔽的声明（设备本来就没 StrongBox）。', 'No strongbox feature XML on this build, so there is nothing to hide (the device likely never had StrongBox).');
    } else if (flag && mounted) {
      state = t('本次开机已生效：PackageManager 已看不到 StrongBox。', 'Active for this boot: PackageManager no longer sees StrongBox.');
    } else if (flag) {
      state = t('已写入标记，但本次开机没挂上（挂载或 SELinux 被拒，见开机日志）。', 'Flag written, but the bind mount did not take this boot (mount or SELinux refused it, see boot log).');
    } else {
      state = t('关闭：重启后恢复系统原本的 feature 声明。', 'Off: the original declaration comes back after a reboot.');
    }
    return (
      '<div class="switch-row' + (targets ? ' switch-warn' : '') + '">' +
      '<div class="switch-main"><div class="row-title">' +
      t('隐藏系统 StrongBox feature（需重启设备）', 'Hide the system StrongBox feature (needs reboot)') +
      '</div><div class="hint">' +
      t(
        '开机时把空的 permissions XML bind mount 到 /system/etc/permissions 的声明上，PackageManager 真的看不到 android.hardware.strongbox_keystore；不改分区，重启即消失。只覆盖这一份 XML 声明，厂商写在别处的无效。需重启，建议同时开上面的级别掩蔽。',
        'At boot an empty permissions XML is bind-mounted over the /system/etc/permissions declaration, so PackageManager really stops reporting android.hardware.strongbox_keystore. The partition is untouched and it vanishes on reboot. Only this XML is covered; a vendor copy elsewhere is not. Needs a reboot; keep the level mask above on as well.'
      ) +
      '</div><div class="hint">' + ui.esc(state) + '</div></div>' +
      '<button class="switch" type="button" role="switch" aria-checked="' +
      (flag ? 'true' : 'false') +
      '" data-act="strongbox-feature"><span class="knob"></span></button></div>'
    );
  }

  function securityCard(ctx) {
    var model = modelOf(ctx, 'config');
    var store = ctx.store.get();
    var body =
      strongboxSwitch(ctx) +
      strongboxFeatureRow(ctx) +
      switchField({
        file: 'config',
        section: 'main',
        key: 'retire_stale_keybox_bound_keys',
        label: t('更换 keybox 时清理旧密钥', 'Retire keys on keybox change'),
        hint: t('开启后，更换 keybox 会删除旧身份绑定的客户端密钥（下次 keybox 重载时生效）。', 'When on, changing the keybox deletes client keys bound to the previous identity at the next keybox reload.'),
        value: model.main.retire_stale_keybox_bound_keys
      }) +
      switchField({
        file: 'config',
        section: 'main',
        key: 'force_skip_system_biometric_hat_verification',
        label: t('跳过系统生物识别校验（不安全）', 'Skip system biometric verification (unsafe)'),
        hint: t('仅在确认设备 System KeyMint 无法校验生物识别 token 时使用，不是通用的指纹修复。', 'Only for devices whose System KeyMint cannot verify biometric tokens. Not a general fingerprint fix.'),
        value: model.main.force_skip_system_biometric_hat_verification,
        danger: true
      }) +
      '<div class="kv-list">' +
      kv(t('密钥材料', 'Key material'), store.cryptoPresent ? t('已检测到（面板不显示、不修改）', 'present (never shown or edited)') : t('未检测到', 'not found')) +
      kv('auth_token_hmac_key', store.authTokenKeyPresent ? t('已设置自定义值', 'custom value set') : t('由 shared secret 派生', 'derived from shared secret')) +
      '</div>' +
      '<div class="note">' +
      KP.ui.icon('lock') +
      '<div>' +
      t('根密钥种子一旦改变，旧密钥可能无法再打开。请只在备份后再手动修改 config.toml。', 'Changing the root seeds can make existing keys unopenable. Only edit config.toml manually after a backup.') +
      '</div></div>';
    return card('security', 'lock', t('密钥与安全', 'Keys & security'), t('谨慎修改', 'Change with care'), body);
  }

  function kv(key, value) {
    return (
      '<div class="kv-row"><span class="kv-key">' +
      KP.ui.esc(key) +
      '</span><span class="kv-value">' +
      KP.ui.esc(value) +
      '</span></div>'
    );
  }

  function logCard(ctx) {
    var cfg = modelOf(ctx, 'config');
    var inj = modelOf(ctx, 'injector');
    var levels = KP.store.LOG_LEVELS;
    return card(
      'logs',
      'file',
      t('日志级别', 'Log levels'),
      t('排查问题时建议 debug。', 'Use debug while troubleshooting.'),
      selectField({ file: 'injector', section: 'main', key: 'log_level', label: t('Injector 日志', 'Injector log'), value: inj.main.log_level, options: levels }) +
        selectField({
          file: 'config',
          section: 'main',
          key: 'log_level',
          label: t('KeyMint 日志', 'KeyMint log'),
          value: cfg.main.log_level,
          options: levels,
          hint: t('修改 KeyMint 日志级别需要重启 KeyMint。', 'Changing the KeyMint level requires a KeyMint restart.'),
          badge: t('需重启 KeyMint', 'restart')
        })
    );
  }

  var PAGE_CARDS = {
    trust: ['trust'],
    device: ['device'],
    intercept: ['intercept'],
    security: ['security'],
    logs: ['logs', 'delays'],
    apppatch: ['apppatch']
  };

  var CONFIG_PAGES = [
    ['trust', 'shield', function () { return t('信任参数', 'Trust profile'); }, function () { return t('启动状态、补丁级别、vbmeta 与锁定状态', 'Verified boot, patch levels, vbmeta and lock state'); }],
    ['device', 'eye', function () { return t('设备标识', 'Device identity'); }, function () { return t('品牌、型号、序列号、IMEI / MEID', 'Brand, model, serial and telephony IDs'); }],
    ['intercept', 'list', function () { return t('拦截操作', 'Intercepted operations'); }, function () { return t('选择哪些 KeyMint 调用交给 OMK', 'Choose which KeyMint calls OMK handles'); }],
    ['security', 'lock', function () { return t('密钥与安全', 'Keys & security'); }, function () { return t('StrongBox、旧密钥清理与生物识别兼容', 'StrongBox, stale keys and biometric compatibility'); }],
    ['logs', 'file', function () { return t('日志与延迟', 'Logs & timing'); }, function () { return t('日志级别、三档随机延迟', 'Log levels and three timing ranges'); }],
    ['apppatch', 'sliders', function () { return t('每应用补丁级别', 'Per-app patch levels'); }, function () { return t('按包名覆盖 attestation 补丁级别', 'Override attestation patch levels by package'); }]
  ];

  function configPage(id) {
    if (id === 'trust') return { title: t('信任参数', 'Trust profile'), desc: t('仅影响证书里报告的值，不修复硬件或撤销状态。', 'Only changes reported values; it does not fix hardware or revocation.'), body: trustCard };
    if (id === 'device') return { title: t('设备标识', 'Device identity'), desc: t('仅在应用请求 attestation ID 时使用。', 'Used only when an app requests attestation IDs.'), body: deviceCard };
    if (id === 'intercept') return { title: t('拦截操作', 'Intercepted operations'), desc: t('正常使用建议全部开启。', 'Keep all enabled for normal use.'), body: interceptCard };
    if (id === 'security') return { title: t('密钥与安全', 'Keys & security'), desc: t('谨慎修改；根密钥种子变化可能导致旧密钥无法打开。', 'Change with care; changing root seeds can make old keys unopenable.'), body: securityCard };
    if (id === 'logs') return { title: t('日志与延迟', 'Logs & timing'), desc: t('排查问题时使用 debug；延迟只掩盖速度差，不提供硬件安全性。', 'Use debug while troubleshooting; timing only blurs the speed gap.'), body: function (ctx) { return logCard(ctx) + delayCard(ctx); } };
    return { title: t('每应用补丁级别', 'Per-app patch levels'), desc: t('按包名改写 attestation 里的补丁级别。', 'Rewrite attestation patch levels per package.'), body: appPatchCard };
  }

  KP.views.config = {
    render: function (ctx) {
      var store = ctx.store.get();
      var ui = KP.ui;
      if (!store.files.config || !store.files.injector) {
        return (
          '<section class="page">' +
          KP.ui.empty(
            'alert',
            t('配置文件尚未生成', 'Configuration files are missing'),
            t('启动一次 ForgeKey 或重启设备后再打开此页。', 'Start ForgeKey once or reboot, then reopen this page.')
          ) +
          '</section>'
        );
      }
      if (!V.page) {
        return (
          '<section class="page">' +
          '<div class="page-head"><div><h2>' +
          t('参数', 'Configuration') +
          '</h2><p class="muted">' +
          t('选择一个分类进入专属设置页。修改会立即写入 OMK 配置文件；标注「需重启」的项要重启对应组件才生效。', 'Open a category to edit its settings. Changes are written to the OMK files immediately. Items marked restart apply after restarting that component.') +
          '</p></div></div>' +
          '<div class="config-menu">' +
          CONFIG_PAGES.map(function (entry) {
            return (
              '<button class="config-entry" type="button" data-config-page="' + entry[0] + '">' +
              '<span class="config-entry-icon">' + ui.icon(entry[1]) + '</span>' +
              '<span class="config-entry-text"><span class="config-entry-title">' + ui.esc(entry[2]()) + '</span>' +
              '<span class="config-entry-desc">' + ui.esc(entry[3]()) + '</span></span>' +
              '<span class="config-entry-chev">' + ui.icon('chevron') + '</span></button>'
            );
          }).join('') +
          '</div></section>'
        );
      }
      var page = configPage(V.page);
      return (
        '<section class="page">' +
        '<div class="page-head config-subhead"><div><h2>' + ui.esc(page.title) +
        '</h2><p class="muted">' + ui.esc(page.desc) + '</p></div>' +
        '<button class="btn small ghost config-back" type="button" data-config-back>' + ui.icon('chevron') + t('返回', 'Back') + '</button></div>' +
        page.body(ctx) +
        '</section>'
      );
    },

    mount: function (root, ctx) {
      wire(root, ctx);
    },

    update: function () {}
  };

  function wire(root, ctx) {
    var save = async function (file, section, key, value) {
      var apply = file === 'config' ? ctx.applyConfig : ctx.applyInjector;
      var ok = await apply(
        function (model) {
          setPath(model, section, key, value);
        },
        { banner: false }
      );
      if (!ok) ctx.renderView();
    };

    root.onclick = function (event) {
      var pageBtn = event.target.closest('[data-config-page]');
      if (pageBtn) {
        V.page = pageBtn.getAttribute('data-config-page');
        (PAGE_CARDS[V.page] || []).forEach(function (id) {
          V.open[id] = true;
        });
        ctx.renderView();
        return;
      }
      var backBtn = event.target.closest('[data-config-back]');
      if (backBtn) {
        V.page = null;
        ctx.renderView();
        return;
      }
      var toggle = event.target.closest('[data-kind="bool"]');
      if (toggle) {
        handleSwitch(toggle, ctx);
        return;
      }
      var collapse = event.target.closest('[data-collapse]');
      if (collapse) {
        var id = collapse.getAttribute('data-collapse');
        var willOpen = !collapse.parentNode.classList.contains('open');
        V.open[id] = willOpen;
        collapse.parentNode.classList.toggle('open', willOpen);
        return;
      }
      var reveal = event.target.closest('[data-reveal]');
      if (reveal) {
        var input = root.querySelector('#' + reveal.getAttribute('data-reveal'));
        if (input) {
          var show = input.type === 'password';
          input.type = show ? 'text' : 'password';
          reveal.innerHTML = KP.ui.icon(show ? 'lock' : 'eye');
        }
        return;
      }
      var quick = event.target.closest('[data-quick-set]');
      if (quick) {
        var wrap = quick.closest('[data-field-wrap]');
        var target = wrap ? wrap.querySelector('input[data-key]') : null;
        if (!target) return;
        var kind = quick.getAttribute('data-quick-set');
        var date = new Date();
        var day = '05';
        if (kind === 'auto') target.value = 'auto';
        else if (kind === 'latest') target.value = 'latest';
        else target.value = date.getFullYear() + '-' + ('0' + (date.getMonth() + 1)).slice(-2) + '-' + day;
        target.dispatchEvent(new Event('change', { bubbles: true }));
        return;
      }
      var act = event.target.closest('[data-act]');
      if (act) {
        var action = act.getAttribute('data-act');
        if (action === 'intercept-all') {
          var enabled = act.getAttribute('data-value') === '1';
          ctx.applyInjector(function (model) {
            KP.store.INTERCEPT_KEYS.forEach(function (key) {
              model.intercept[key] = enabled;
            });
          }, { banner: false }).then(function (ok) {
            if (ok) ctx.renderView();
          });
        } else if (action === 'fill-device') {
          ctx.fillDeviceFromSystem();
        } else if (action === 'strongbox-feature') {
          var status = ctx.store.get().status || {};
          var wanted = status.strongbox_feature_flag === '1' ? 'off' : 'on';
          ctx.withBusy(t('正在写入标记…', 'Writing the flag…'), function () {
            return KP.bridge.strongbox(wanted).then(function () {
              ctx.ui.toast(
                wanted === 'on'
                  ? t('已写入，重启设备后生效', 'Written; reboot to apply')
                  : t('已清除，重启后恢复', 'Cleared; reboot to restore'),
                'success'
              );
              return ctx.reload();
            });
          });
        } else if (action === 'profile-add') {
          var profiles = modelOf(ctx, 'config').app_patch_levels || [];
          profiles.push({ target: '', os: '', vendor: '', boot: '', extra: [] });
          ctx.applyConfig(function (model) {
            model.app_patch_levels = profiles;
          }, { banner: false }).then(function (ok) {
            if (ok) ctx.renderView();
          });
        } else if (action === 'profile-del') {
          var index = Number(act.getAttribute('data-index'));
          var list = (modelOf(ctx, 'config').app_patch_levels || []).slice();
          list.splice(index, 1);
          ctx.applyConfig(function (model) {
            model.app_patch_levels = list;
          }, { banner: false }).then(function (ok) {
            if (ok) ctx.renderView();
          });
        }
      }
    };

    root.onchange = async function (event) {
      var el = event.target.closest('[data-kind]');
      if (!el) return;
      var file = el.getAttribute('data-file');
      var section = el.getAttribute('data-section') || '';
      var key = el.getAttribute('data-key');
      var kind = el.getAttribute('data-kind');
      var value;

      if (kind === 'bool') return;

      if (kind === 'delay') {
        await handleDelay(root, ctx, el);
        return;
      }
      if (kind === 'profile') {
        await handleProfiles(root, ctx, el);
        return;
      }

      value = el.value;
      var error = validateValue(key, value, file);
      var wrap = el.closest('.field');
      var errorBox = wrap ? wrap.querySelector('.field-error') : null;
      if (error) {
        if (errorBox) {
          errorBox.textContent = error;
          errorBox.hidden = false;
        }
        el.classList.add('invalid');
        return;
      }
      if (errorBox) errorBox.hidden = true;
      el.classList.remove('invalid');
      await save(file, section, key, value.trim());
    };
  }

  async function handleSwitch(el, ctx) {
    var file = el.getAttribute('data-file');
    var section = el.getAttribute('data-section') || '';
    var key = el.getAttribute('data-key');
    var value = el.getAttribute('aria-checked') !== 'true';

    if (key === 'force_skip_system_biometric_hat_verification' && value) {
      var ok = await KP.ui.confirm({
        title: t('开启不安全的兼容开关？', 'Enable an unsafe switch?'),
        message: t(
          '这会跳过系统对生物识别 token 的 MAC 校验，只应在诊断设备问题时临时使用。',
          'This skips System verification of biometric tokens. Use it only temporarily while diagnosing a device problem.'
        ),
        confirmLabel: t('开启', 'Enable'),
        danger: true
      });
      if (!ok) return;
    }

    el.setAttribute('aria-checked', value ? 'true' : 'false');
    var apply = file === 'config' ? ctx.applyConfig : ctx.applyInjector;
    var saved = await apply(
      function (model) {
        setPath(model, section, key, value);
      },
      { banner: false }
    );
    if (!saved) {
      ctx.renderView();
      return;
    }
    if (section === 'intercept') {
      var counter = ctx.store.get().injector.intercept;
      var enabled = Object.keys(counter).filter(function (item) {
        return counter[item];
      }).length;
      var label = document.getElementById('intercept-count');
      if (label) label.textContent = t('已开启 ', 'Enabled ') + enabled + ' / 10';
    }
  }

  async function handleDelay(root, ctx, el) {
    var key = el.getAttribute('data-key');
    var pair = [null, null];
    var inputs = root.querySelectorAll('[data-kind="delay"][data-key="' + key + '"]');
    for (var i = 0; i < inputs.length; i++) {
      pair[Number(inputs[i].getAttribute('data-slot'))] = Number(inputs[i].value);
    }
    var errorBox = el.closest('.field') ? el.closest('.field').querySelector('.field-error') : null;
    if (!KP.omkext.validDelayPair(pair)) {
      if (errorBox) {
        errorBox.textContent = t('需满足 0 ≤ 最小 ≤ 最大 ≤ 250', 'Need 0 ≤ minimum ≤ maximum ≤ 250');
        errorBox.hidden = false;
      }
      el.classList.add('invalid');
      return;
    }
    if (errorBox) errorBox.hidden = true;
    root.querySelectorAll('[data-kind="delay"][data-key="' + key + '"]').forEach(function (input) {
      input.classList.remove('invalid');
    });
    await ctx.applyConfig(function (model) {
      model.main[key] = pair;
    }, { banner: false });
  }

  function readProfileRows(root, ctx) {
    var rows = root.querySelectorAll('[data-profile-row]');
    var profiles = [];
    rows.forEach(function (row) {
      var profile = { target: '', os: '', vendor: '', boot: '', extra: [] };
      var old = (modelOf(ctx, 'config').app_patch_levels || [])[Number(row.getAttribute('data-index'))];
      if (old && old.extra) profile.extra = old.extra;
      row.querySelectorAll('[data-slot]').forEach(function (input) {
        var slot = input.getAttribute('data-slot');
        if (slot === 'target') profile.target = input.value.trim();
        else profile[slot] = input.value.trim();
      });
      if (profile.target || profile.os || profile.vendor || profile.boot) profiles.push(profile);
    });
    return profiles;
  }

  async function handleProfiles(root, ctx, el) {
    var row = el.closest('[data-profile-row]');
    var errorBox = row ? row.querySelector('.field-error') : null;
    var profiles = readProfileRows(root, ctx);
    var bad = null;
    profiles.forEach(function (profile) {
      if (bad) return;
      if (!KP.omkext.validTarget(profile.target)) {
        bad = t('目标是非法包名：', 'Invalid package target: ') + (profile.target || '?');
        return;
      }
      ['os', 'vendor', 'boot'].forEach(function (slot) {
        if (!bad && !KP.omkext.validPatchValue(slot, profile[slot])) {
          bad = t('补丁级别无效：', 'Invalid patch level: ') + slot + ' = ' + profile[slot];
        }
      });
    });
    if (bad) {
      if (errorBox) {
        errorBox.textContent = bad;
        errorBox.hidden = false;
      }
      el.classList.add('invalid');
      return;
    }
    if (errorBox) errorBox.hidden = true;
    await ctx.applyConfig(function (model) {
      model.app_patch_levels = profiles;
    }, { banner: false });
  }

  function validateValue(key, raw, file) {
    var value = String(raw || '').trim();
    if (file === 'injector') {
      if (key === 'log_level' && KP.store.LOG_LEVELS.indexOf(value) < 0) return t('日志级别无效', 'Invalid log level');
      return '';
    }
    if (key === 'log_level' && KP.store.LOG_LEVELS.indexOf(value) < 0) return t('日志级别无效', 'Invalid log level');
    if (key === 'os_version') {
      if (value === 'auto' || (/^\d{1,2}$/.test(value) && Number(value) <= 99)) return '';
      return t('只能是 auto 或 0-99', 'Use auto or a number from 0 to 99');
    }
    if (['security_patch', 'os_patchlevel', 'vendor_patchlevel', 'boot_patchlevel'].indexOf(key) >= 0) {
      if (value === 'auto' || value === 'latest') return '';
      if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return '';
      if (key === 'boot_patchlevel' && /^\d+$/.test(value)) return '';
      return t('只能是 auto、latest 或 YYYY-MM-DD', 'Use auto, latest or YYYY-MM-DD');
    }
    if (key === 'vb_key' || key === 'vb_hash') {
      if (value === 'auto' || value === 'random') return '';
      if (/^[0-9a-fA-F]{64}$/.test(value)) return '';
      return t('只能是 auto、random 或 64 位十六进制', 'Use auto, random or 64 hex characters');
    }
    if (/[\u0000-\u001f]/.test(value)) return t('不能包含控制字符', 'Control characters are not allowed');
    if (value.length > 256) return t('过长', 'Too long');
    return '';
  }
})(window);