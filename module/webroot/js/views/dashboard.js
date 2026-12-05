/* Overview page. */
(function (root) {
  'use strict';
  var KP = (root.KP = root.KP || {});
  KP.views = KP.views || {};

  function chip(ok, okText, badText, toneWhenBad) {
    return (
      '<span class="pill ' +
      (ok ? 'pill-ok' : 'pill-' + (toneWhenBad || 'bad')) +
      '">' +
      '<span class="pill-dot"></span>' +
      KP.ui.esc(ok ? okText : badText) +
      '</span>'
    );
  }

  function statusBlock(ctx) {
    var store = ctx.store;
    var ui = KP.ui;
    var s = store.get().status || {};
    var sum = store.statusSummary();
    var model = store.get();

    if (!sum.omkInstalled) {
      return (
        '<div class="card card-warn">' +
        '<div class="card-title">' +
        ui.icon('alert') +
        '<span>' +
        t('未检测到 ForgeKey', 'ForgeKey not found') +
        '</span></div>' +
        '<p class="muted">' +
        t(
          '本面板只负责读写 ForgeKey 的配置。请先安装并启用 ForgeKey（Android 13+），然后重启设备使其生成 config.toml 与 injector.toml。',
          'This panel only edits ForgeKey configuration. Install and enable ForgeKey first (Android 13+), then reboot so it creates config.toml and injector.toml.'
        ) +
        '</p>' +
        '<div class="row-actions">' +
        '<button class="btn" data-act="open-link" data-url="https://github.com/qwq233/OhMyKeymint">' +
        t('打开上游 Oh My Keymint 仓库', 'Open upstream Oh My Keymint repo') +
        '</button>' +
        '<button class="btn ghost" data-act="refresh">' +
        ui.icon('refresh') +
        t('重新检测', 'Check again') +
        '</button>' +
        '</div></div>'
      );
    }

    var warnings = [];
    if (s.omk_webui_exists === '1' && s.panel_builtin !== '1') {
      warnings.push(
        '<div class="notice notice-info">' +
          ui.icon('info') +
          '<div>' +
          t('该 ForgeKey 版本自带 WebUI（例如第三方 fork）。本面板不会也无法融合，建议直接使用它自带的面板；本面板仍可用于备份、权限修复与日志导出。', 'This ForgeKey build ships its own WebUI (for example a third-party fork). This panel cannot fuse with it; use the built-in panel too, or keep this one for backups, permission repair and log export.') +
          '</div></div>'
      );
    }
    if (sum.omkDisabled) {
      warnings.push(
        '<div class="notice notice-warn">' +
          ui.icon('alert') +
          '<div>' +
          t('ForgeKey 当前处于禁用状态，注入不会生效。在管理器中启用模块后重启设备。', 'ForgeKey is disabled, so injection will not work. Enable the module in your manager and reboot.') +
          '</div></div>'
      );
    }
    if (s.omk_data_exists !== '1') {
      warnings.push(
        '<div class="notice notice-info">' +
          ui.icon('info') +
          '<div>' +
          t('OMK 数据目录尚未创建。开机后 ForgeKey 会生成配置与密钥箱。', 'The OMK data directory does not exist yet. ForgeKey creates it (with configs and keybox) on boot.') +
          '</div></div>'
      );
    } else {
      if (s.config_exists !== '1' || s.injector_exists !== '1') {
        warnings.push(
          '<div class="notice notice-warn">' +
            ui.icon('alert') +
            '<div>' +
            t('缺少 config.toml 或 injector.toml。重启设备让 ForgeKey 重新生成它们。', 'config.toml or injector.toml is missing. Reboot so ForgeKey can regenerate them.') +
            '</div></div>'
        );
      }
      if (!sum.keymintAlive) {
        warnings.push(
          '<div class="notice notice-bad">' +
            ui.icon('alert') +
            '<div>' +
            t('KeyMint 进程未运行。可尝试启动守护进程，或检查 KeyMint 日志。', 'The KeyMint process is not running. Try starting the daemons, or check the KeyMint log.') +
            '</div></div>'
        );
      } else if (!sum.injected) {
        if (s.keystore_pid === '0') {
          warnings.push(
            '<div class="notice notice-bad">' +
              ui.icon('alert') +
              '<div>' +
              t('没有找到 keystore2 进程。系统密钥服务可能未启动，请重启设备。', 'No keystore2 process was found. Reboot the device; the system key service may not be running.') +
              '</div></div>'
          );
        } else if (s.injector_daemon_alive !== '1') {
          warnings.push(
            '<div class="notice notice-bad">' +
              ui.icon('alert') +
              '<div>' +
              t('Injector 守护进程未运行，keystore2 不会被注入。到「工具 → 启动守护进程」或重启设备。', 'The injector daemon is not running, so keystore2 will not be injected. Use Tools → Start daemons or reboot.') +
              '</div></div>'
          );
        } else {
          warnings.push(
            '<div class="notice notice-warn">' +
              ui.icon('info') +
              '<div>' +
              t('keystore2 尚未注入 OMK，正在等待或在重启中。若长时间如此，可重启 Injector。', 'keystore2 is not injected yet. If this persists, restart the injector.') +
              '</div></div>'
          );
        }
      }
      if (s.keybox_exists !== '1') {
        warnings.push(
          '<div class="notice notice-warn">' +
            ui.icon('key') +
            '<div>' +
            t('密钥箱 keybox.xml 不存在，证书链可能使用 AOSP 默认值。', 'keybox.xml is missing; the certificate chain may fall back to AOSP defaults.') +
            '</div></div>'
        );
      }
    }
    if (sum.restartPending) {
      warnings.push(
        '<div class="notice notice-info">' + ui.icon('restart') + '<div>' + t('有一个重启请求尚未被守护进程处理。', 'A restart request is still pending.') + '</div></div>'
      );
    }

    var interceptOn = 0;
    Object.keys(model.injector.intercept).forEach(function (key) {
      if (model.injector.intercept[key]) interceptOn++;
    });
    var certCount = 0;
    if (ctx.state.keyboxes && ctx.state.keyboxes.tee && ctx.state.keyboxes.tee.certs) {
      certCount = Number(ctx.state.keyboxes.tee.certs) || 0;
    }

    var stat =
      '<div class="stats">' +
      '<div class="stat"><div class="stat-value">' +
      model.injector.scoop.length +
      '</div><div class="stat-label">' +
      t('作用域应用', 'Scooped apps') +
      '</div></div>' +
      '<div class="stat"><div class="stat-value">' +
      model.injector.filter.deny_packages.length +
      '</div><div class="stat-label">' +
      t('排除应用', 'Denied apps') +
      '</div></div>' +
      '<div class="stat"><div class="stat-value">' +
      interceptOn +
      '<span class="stat-sub">/10</span></div><div class="stat-label">' +
      t('拦截操作', 'Intercepted') +
      '</div></div>' +
      '<div class="stat"><div class="stat-value">' +
      certCount +
      '</div><div class="stat-label">' +
      t('密钥箱证书', 'Keybox certs') +
      '</div></div>' +
      '</div>';

    return (
      '<div class="hero card">' +
      '<div class="hero-top">' +
      '<div class="hero-title"><span class="brand-mark">' +
      ui.icon('shield') +
      '</span><div><h2>ForgeKey</h2><div class="muted small">' +
      ui.esc(s.omk_version || t('版本未知', 'unknown version')) +
      '</div></div></div>' +
      '<div class="hero-pills">' +
      chip(sum.keymintAlive, t('KeyMint 运行', 'KeyMint running'), t('KeyMint 停止', 'KeyMint stopped')) +
      chip(sum.injected, t('已注入 keystore2', 'keystore2 injected'), t('未注入', 'not injected'), 'warn') +
      '</div></div>' +
      stat +
      '</div>' +
      (warnings.length ? '<div class="warnings">' + warnings.join('') + '</div>' : '') +
      '<div class="action-grid">' +
      action('restart', 'keymint', 'restart', t('重启 KeyMint', 'Restart KeyMint'), t('应用新配置', 'Apply config'), 'primary') +
      action('restart', 'injector', 'refresh', t('重启 Injector', 'Restart Injector'), t('重新注入 keystore2', 'Re-inject keystore2')) +
      action('restart', 'all', 'restart', t('全部重启', 'Restart all'), t('KeyMint + Injector', 'KeyMint + Injector')) +
      action('repair', '', 'lock', t('修复权限', 'Fix permissions'), t('keystore 可读写', 'keystore access')) +
      '</div>'
    );
  }

  function action(act, which, icon, title, sub, variant) {
    return (
      '<button class="action ' +
      (variant || '') +
      '" data-act="' +
      act +
      '"' +
      (which ? ' data-which="' + which + '"' : '') +
      '>' +
      '<span class="action-icon">' +
      KP.ui.icon(icon) +
      '</span><span class="action-text"><strong>' +
      KP.ui.esc(title) +
      '</strong><small>' +
      KP.ui.esc(sub) +
      '</small></span></button>'
    );
  }

  function fileRow(title, exists, mtime, tabId) {
    return (
      '<div class="list-row">' +
      '<span class="row-icon">' +
      KP.ui.icon(exists ? 'file' : 'alert') +
      '</span>' +
      '<div class="row-main"><div class="row-title">' +
      KP.ui.esc(title) +
      '</div><div class="row-sub">' +
      (exists ? t('已生成 · ', 'present · ') + KP.ui.timeAgo(mtime) : t('尚未生成', 'not created yet')) +
      '</div></div>' +
      '<button class="btn small ghost" data-act="goto" data-tab="' +
      tabId +
      '">' +
      t('查看', 'Open') +
      '</button></div>'
    );
  }

  function environment(ctx) {
    var s = ctx.store.get().status || {};
    var rows = [
      [t('Android', 'Android'), (s.android_release || '?') + ' (SDK ' + (s.android_sdk || '?') + ')'],
      [t('设备', 'Device'), s.device_model || '-'],
      [t('Root 管理器', 'Root manager'), s.root_manager || '-'],
      [t('keystore2 PID', 'keystore2 PID'), s.keystore_pid && s.keystore_pid !== '0' ? s.keystore_pid : t('未运行', 'not running')],
      [t('面板版本', 'Panel version'), s.panel_version || '-'],
      [t('数据目录', 'Data directory'), s.omk_data_exists === '1' ? '/data/misc/keystore/omk' : t('不存在', 'missing')]
    ];
    return (
      '<div class="card list">' +
      rows
        .map(function (row) {
          return (
            '<div class="kv-row"><span class="kv-key">' +
            KP.ui.esc(row[0]) +
            '</span><span class="kv-value">' +
            KP.ui.esc(row[1]) +
            '</span></div>'
          );
        })
        .join('') +
      '</div>'
    );
  }

  KP.views.dashboard = {
    render: function (ctx) {
      var ui = KP.ui;
      var s = ctx.store.get().status || {};
      return (
        '<section class="page">' +
        '<div id="status-block">' +
        statusBlock(ctx) +
        '</div>' +
        '<div class="section-head"><h3>' +
        t('配置文件', 'Configuration files') +
        '</h3></div>' +
        '<div class="card list">' +
        fileRow('config.toml', s.config_exists === '1', s.config_mtime, 'config') +
        fileRow('injector.toml', s.injector_exists === '1', s.injector_mtime, 'scope') +
        fileRow('keybox.xml', s.keybox_exists === '1', s.keybox_mtime, 'keybox') +
        '</div>' +
        '<div class="section-head"><h3>' +
        t('运行环境', 'Environment') +
        '</h3></div>' +
        environment(ctx) +
        '<div class="section-head"><h3>' +
        t('维护', 'Maintenance') +
        '</h3></div>' +
        '<div class="card list">' +
        '<div class="list-row"><span class="row-icon">' +
        ui.icon('upload') +
        '</span><div class="row-main"><div class="row-title">' +
        t('启动守护进程', 'Start daemons') +
        '</div><div class="row-sub">' +
        t('仅在守护进程已停止时使用', 'Only when the daemons are stopped') +
        '</div></div><button class="btn small ghost" data-act="start-daemons">' +
        t('启动', 'Start') +
        '</button></div>' +
        '<div class="list-row"><span class="row-icon">' +
        ui.icon('download') +
        '</span><div class="row-main"><div class="row-title">' +
        t('导出日志', 'Export logs') +
        '</div><div class="row-sub">/sdcard/Download/KeymintPanel/logs</div></div>' +
        '<button class="btn small ghost" data-act="export-log" data-log="keymint">KeyMint</button>' +
        '</div>' +
        '<div class="list-row"><span class="row-icon">' +
        ui.icon('refresh') +
        '</span><div class="row-main"><div class="row-title">' +
        t('刷新状态', 'Refresh status') +
        '</div><div class="row-sub">' +
        t('每 20 秒自动刷新', 'Auto refresh every 20s') +
        '</div></div><button class="btn small ghost" data-act="refresh">' +
        t('刷新', 'Refresh') +
        '</button></div>' +
        '</div>' +
        '<div class="footnote">' +
        t('') +
        '</div>' +
        '</section>'
      );
    },

    mount: function (root, ctx) {
      root.onclick = function (event) {
        var target = event.target.closest('[data-act]');
        if (!target) return;
        var act = target.getAttribute('data-act');
        if (act === 'restart') ctx.restart(target.getAttribute('data-which'));
        else if (act === 'repair') ctx.repairPermissions();
        else if (act === 'start-daemons') ctx.startDaemons();
        else if (act === 'refresh') ctx.reload();
        else if (act === 'goto') ctx.navigate(target.getAttribute('data-tab'));
        else if (act === 'export-log') ctx.exportLog(target.getAttribute('data-log'));
        else if (act === 'open-link') ctx.openExternal(target.getAttribute('data-url'));
      };
    },

    update: function (root, ctx) {
      var block = root.querySelector('#status-block');
      if (!block) return;
      block.innerHTML = statusBlock(ctx);
    }
  };
})(window);