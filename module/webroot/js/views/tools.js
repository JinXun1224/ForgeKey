/* Tools page: logs, backups, maintenance and about. */
(function (root) {
  'use strict';
  var KP = (root.KP = root.KP || {});
  KP.views = KP.views || {};

  var L = {
    name: 'keymint',
    lines: 200,
    auto: false,
    filter: '',
    text: '',
    timer: null
  };

  function segmentedLog() {
    return (
      '<div class="segmented">' +
      ['keymint', 'injector']
        .map(function (name) {
          return (
            '<button class="segment' +
            (L.name === name ? ' active' : '') +
            '" data-log-tab="' +
            name +
            '">' +
            (name === 'keymint' ? 'KeyMint' : 'Injector') +
            '</button>'
          );
        })
        .join('') +
      '</div>'
    );
  }

  function filtered() {
    var query = L.filter.trim().toLowerCase();
    if (!query) return L.text;
    return L.text
      .split('\n')
      .filter(function (line) {
        return line.toLowerCase().indexOf(query) >= 0;
      })
      .join('\n');
  }

  function logCard() {
    return (
      '<section class="card">' +
      '<div class="card-title-row"><div class="card-title">' +
      KP.ui.icon('file') +
      '<span>' +
      t('日志', 'Logs') +
      '</span></div>' +
      '<button class="btn small ghost" data-act="refresh-log">' +
      KP.ui.icon('refresh') +
      t('刷新', 'Refresh') +
      '</button></div>' +
      segmentedLog() +
      '<div class="log-controls">' +
      '<label class="inline-label">' +
      t('行数', 'Lines') +
      '<select class="input select small" id="log-lines">' +
      [100, 200, 500, 1000]
        .map(function (n) {
          return '<option value="' + n + '"' + (L.lines === n ? ' selected' : '') + '>' + n + '</option>';
        })
        .join('') +
      '</select></label>' +
      '<label class="switch-label"><span>' +
      t('自动刷新', 'Auto refresh') +
      '</span><button class="switch" role="switch" aria-checked="' +
      (L.auto ? 'true' : 'false') +
      '" data-act="toggle-auto"><span class="knob"></span></button></label>' +
      '<button class="btn small ghost" data-act="export-log">' +
      KP.ui.icon('download') +
      t('导出', 'Export') +
      '</button>' +
      '</div>' +
      '<div class="toolbar"><label class="search">' +
      KP.ui.icon('search') +
      '<input id="log-filter" type="search" placeholder="' +
      t('过滤日志', 'Filter log') +
      '" value="' +
      KP.ui.esc(L.filter) +
      '"></label></div>' +
      '<pre class="logbox" id="log-output">' +
      KP.ui.esc(t('正在读取…', 'Loading…')) +
      '</pre>' +
      '<div class="hint" id="log-meta"></div>' +
      '</section>'
    );
  }

  function backupCard() {
    return (
      '<section class="card">' +
      '<div class="card-title-row"><div class="card-title">' +
      KP.ui.icon('download') +
      '<span>' +
      t('备份', 'Backups') +
      '</span></div>' +
      '<button class="btn small primary" data-act="backup-create">' +
      KP.ui.icon('plus') +
      t('新建备份', 'Create') +
      '</button></div>' +
      '<div class="note">' +
      KP.ui.icon('lock') +
      '<div>' +
      t('备份包含 config.toml（密钥种子）与 keybox.xml（私钥），保存在 /data/adb/keymint_panel/backups，权限 0600。请勿外传。', 'Backups contain config.toml (seeds) and keybox.xml (private keys), stored under /data/adb/keymint_panel/backups with mode 0600. Do not share them.') +
      '</div></div>' +
      '<div id="backup-list" class="list compact"><div class="hint">' + t('正在读取…', 'Loading…') + '</div></div>' +
      '</section>'
    );
  }

  function maintenanceCard(ctx) {
    var s = ctx.store.get().status || {};
    return (
      '<section class="card">' +
      '<div class="card-title">' +
      KP.ui.icon('wrench') +
      '<span>' +
      t('维护', 'Maintenance') +
      '</span></div>' +
      '<div class="kv-list">' +
      '<div class="kv-row"><span class="kv-key">' +
      t('助手脚本', 'Helper') +
      '</span><span class="kv-value">' +
      (s.helper === '1' ? t('就绪', 'ready') : t('不可用', 'unavailable')) +
      '</span></div>' +
      '<div class="kv-row"><span class="kv-key">' +
      t('配置目录', 'Config dir') +
      '</span><span class="kv-value"><code>/data/misc/keystore/omk</code></span></div>' +
      '<div class="kv-row"><span class="kv-key">' +
      t('状态目录', 'State dir') +
      '</span><span class="kv-value"><code>/data/adb/keymint_panel</code></span></div>' +
      '<div class="kv-row"><span class="kv-key">' +
      t('日志目录', 'Log dir') +
      '</span><span class="kv-value"><code>/data/misc/keystore/omk/logs</code></span></div>' +
      '</div>' +
      '<div class="row-actions wrap">' +
      '<button class="btn small ghost" data-act="repair">' +
      KP.ui.icon('lock') +
      t('修复文件权限', 'Fix permissions') +
      '</button>' +
      '<button class="btn small ghost" data-act="start-daemons">' +
      KP.ui.icon('upload') +
      t('启动守护进程', 'Start daemons') +
      '</button>' +
      '<button class="btn small ghost" data-act="theme">' +
      KP.ui.icon('eye') +
      t('切换主题', 'Theme') +
      '</button>' +
      '</div>' +
      '<div class="switch-row">' +
      '<div class="switch-main"><div class="row-title">' +
      t('已内置于 ForgeKey 模块', 'Built into the ForgeKey module') +
      '</div><div class="hint" id="integrate-hint">' +
      t('本面板随 ForgeKey 一起安装，模块行上的 WebUI / 操作按钮直接打开它；要移除请通过管理器卸载模块。', 'This panel ships with ForgeKey; the WebUI / Action buttons on that module row open it. Remove it by uninstalling the module in your manager.') +
      '</div></div>' +
      '<button class="switch" role="switch" aria-checked="true" disabled><span class="knob"></span></button>' +
      '</div>' +
      '</section>'
    );
  }

  function aboutCard(ctx) {
    var s = ctx.store.get().status || {};
    var ui = KP.ui;
    return (
      '<section class="card about">' +
      '<div class="about-mark">' +
      ui.icon('shield') +
      '</div>' +
      '<div class="about-title">Keymint Panel</div>' +
      '<div class="about-version">' +
      ui.esc(s.panel_version || 'v?') +
      '</div>' +
      '<p class="muted small">' +
      t('ForgeKey 的控制面板（已内置到模块中，不修改其二进制）。', 'Control panel for ForgeKey, shipped inside the module. ForgeKey binaries are untouched.') +
      '</p>' +
      '<div class="row-actions centered">' +
      '<button class="btn small ghost" data-act="open-link" data-url="https://github.com/qwq233/OhMyKeymint">OMK原版</button>' +
      '<button class="btn small ghost" data-act="open-link" data-url="https://t.me/CalmirCN">' +
      t('Telegram', 'Inspired by') +
      '</button>' +
      '</div>' +
      '<div class="footnote">' +
      t('MIT License · 请勿向 OMK 作者反馈本面板的问题', 'MIT License · Do not report panel issues to the OMK author') +
      '</div>' +
      '</section>'
    );
  }

  KP.views.tools = {
    render: function (ctx) {
      return (
        '<section class="page">' +
        '<div class="page-head"><div><h2>' +
        t('工具', 'Tools') +
        '</h2><p class="muted">' +
        t('日志、备份与维护操作。', 'Logs, backups and maintenance.') +
        '</p></div></div>' +
        logCard() +
        backupCard() +
        maintenanceCard(ctx) +
        aboutCard(ctx) +
        '</section>'
      );
    },

    mount: function (root, ctx) {
      var ui = KP.ui;
      loadLog(root, ctx);
      loadBackups(root, ctx);
      loadIntegration(root, ctx);
      syncAuto(root, ctx);

      root.onclick = function (event) {
        var tab = event.target.closest('[data-log-tab]');
        if (tab) {
          L.name = tab.getAttribute('data-log-tab');
          root.querySelectorAll('[data-log-tab]').forEach(function (button) {
            button.classList.toggle('active', button.getAttribute('data-log-tab') === L.name);
          });
          loadLog(root, ctx);
          return;
        }
        var act = event.target.closest('[data-act]');
        if (!act) return;
        var action = act.getAttribute('data-act');
        if (action === 'refresh-log') loadLog(root, ctx);
        else if (action === 'toggle-auto') {
          L.auto = !L.auto;
          act.setAttribute('aria-checked', L.auto ? 'true' : 'false');
          syncAuto(root, ctx);
        } else if (action === 'export-log') ctx.exportLog(L.name);
        else if (action === 'backup-create') createBackup(ctx);
        else if (action === 'repair') ctx.repairPermissions();
        else if (action === 'start-daemons') ctx.startDaemons();
        else if (action === 'theme') ctx.cycleTheme();
        else if (action === 'integrate-toggle') toggleIntegration(ctx, root, act);
        else if (action === 'self-uninstall') selfUninstall(ctx);
        else if (action === 'open-link') ctx.openExternal(act.getAttribute('data-url'));
        else if (action === 'backup-restore') restoreBackup(ctx, act.getAttribute('data-name'), root);
        else if (action === 'backup-delete') deleteBackup(ctx, act.getAttribute('data-name'), root);
      };

      root.onchange = function (event) {
        if (event.target.id === 'log-lines') {
          L.lines = Number(event.target.value) || 200;
          loadLog(root, ctx);
        }
      };

      var filterTimer = null;
      root.oninput = function (event) {
        if (event.target.id !== 'log-filter') return;
        L.filter = event.target.value;
        clearTimeout(filterTimer);
        filterTimer = setTimeout(function () {
          paintLog(root);
        }, 120);
      };

      return function () {
        if (L.timer) {
          clearInterval(L.timer);
          L.timer = null;
        }
      };
    }
  };

  function syncAuto(root, ctx) {
    if (L.timer) {
      clearInterval(L.timer);
      L.timer = null;
    }
    if (L.auto) {
      L.timer = setInterval(function () {
        loadLog(root, ctx, true);
      }, 3000);
    }
  }

  async function loadLog(root, ctx, quiet) {
    var output = root.querySelector('#log-output');
    if (output && !quiet) output.textContent = t('正在读取…', 'Loading…');
    try {
      L.text = await ctx.api.log(L.name, L.lines);
      paintLog(root);
    } catch (error) {
      if (output) output.textContent = String(error.message || error);
    }
  }

  function paintLog(root) {
    var output = root.querySelector('#log-output');
    if (!output) return;
    var text = filtered();
    var lines = text ? text.split('\n').length : 0;
    output.textContent = text || t('（空）', '(empty)');
    var meta = root.querySelector('#log-meta');
    if (meta) {
      meta.textContent = t('显示 ', 'Showing ') + lines + t(' 行', ' lines') + (L.filter ? t('（已过滤）', ' (filtered)') : '');
    }
  }

  async function loadIntegration(root, ctx) {
    var button = root.querySelector('#integrate-switch');
    var hint = root.querySelector('#integrate-hint');
    if (!button) return;
    try {
      var status = await ctx.api.integrateStatus();
      if (status.supported !== '1') {
        button.disabled = true;
        if (hint) hint.textContent = t('未找到 ForgeKey 模块。', 'ForgeKey module was not found.');
        return;
      }
      var enabled = status.enabled === '1';
      button.disabled = false;
      button.setAttribute('aria-checked', enabled ? 'true' : 'false');
      if (hint && status.disabled === '1') {
        hint.textContent = t('你已关闭融合；重新开启后会再次创建软链接。', 'Fusion is turned off. Turning it on recreates the symlinks.');
      } else if (hint && enabled && status.hidden === '1') {
        hint.textContent = t('已融合，本面板自己的模块条目已从管理器中隐藏。', 'Fused; this panel’s own module entry is hidden from the manager.');
      }
      if (hint && status.omk_webroot_exists === '1' && !enabled) {
        hint.textContent = t('ForgeKey 模块里已有 webroot/action.sh，无法自动集成。', 'The OMK module already has webroot/action.sh, so automatic integration is unavailable.');
      }
    } catch (error) {
      button.disabled = true;
      if (hint) hint.textContent = error.message || String(error);
    }
  }

  async function toggleIntegration(ctx, root, button) {
    var next = button.getAttribute('aria-checked') !== 'true';
    if (next) {
      var ok = await KP.ui.confirm({
        title: t('与 ForgeKey 融合？', 'Fuse with ForgeKey?'),
        message: t(
          '会在 ForgeKey 模块目录创建 webroot 和 action.sh 软链接，并隐藏 Keymint Panel 自己的模块条目；之后从 ForgeKey 那一行打开本面板。ForgeKey 自带的真实文件不会被覆盖，开机锚点会在 OMK 更新后自动重建链接。',
          'This creates webroot and action.sh symlinks in the ForgeKey module and hides Keymint Panel’s own module entry, so the panel is opened from the ForgeKey row. Real files shipped by ForgeKey are never overwritten, and a boot anchor rebuilds the links after an OMK update.'
        ),
        confirmLabel: t('融合', 'Fuse')
      });
      if (!ok) return;
    }

    try {
      var result = await ctx.api.integrate(next ? 'on' : 'off');
      button.setAttribute('aria-checked', result.enabled === '1' ? 'true' : 'false');
      if (next) {
        KP.ui.toast(t('已融合。刷新模块列表后只剩 ForgeKey 条目。', 'Fused. Refresh the module list; only the ForgeKey row remains.'), 'success');
      } else {
        KP.ui.toast(t('已拆分。刷新模块列表后 Keymint Panel 条目会重新出现。', 'Unfused. The Keymint Panel entry returns after the module list refreshes.'), 'success');
      }
    } catch (error) {
      KP.ui.toast(error.message, 'error');
      await loadIntegration(root, ctx);
    }
  }

  async function selfUninstall(ctx) {
    var ok = await KP.ui.confirm({
      title: t('卸载 Keymint Panel？', 'Uninstall Keymint Panel?'),
      message: t(
        '将删除：模块文件、与 ForgeKey 的融合软链接、/data/adb/service.d 开机锚点、配置备份和面板状态目录。ForgeKey 本身不会被修改。此操作不可恢复；卸载后请重启设备并在管理器里刷新模块列表。',
        'This deletes the module files, the OMK fusion links, the /data/adb/service.d boot anchor, configuration backups and the panel state. ForgeKey itself is not modified. This cannot be undone; reboot and refresh the module list afterwards.'
      ),
      confirmLabel: t('永久卸载', 'Uninstall'),
      danger: true
    });
    if (!ok) return;

    await ctx.withBusy(t('正在卸载…', 'Uninstalling…'), async function () {
      try {
        await ctx.api.selfUninstall();
      } catch (error) {
        KP.ui.toast(error.message, 'error');
        return;
      }
      var host = document.getElementById('view');
      if (host) {
        host.innerHTML =
          '<div class="fatal"><div class="fatal-icon">' +
          KP.ui.icon('check') +
          '</div><h2>' +
          t('已卸载', 'Uninstalled') +
          '</h2><p>' +
          t('Keymint Panel 的文件、融合链接和备份已删除。请重启设备，然后重新打开管理器查看模块列表。', 'Keymint Panel files, fusion links and backups were removed. Reboot, then reopen the manager module list.') +
          '</p></div>';
      }
      var nav = document.getElementById('tabbar');
      if (nav) nav.style.display = 'none';
    });
  }

  async function loadBackups(root, ctx) {
    var box = root.querySelector('#backup-list');
    if (!box) return;
    try {
      var items = await ctx.api.backupList();
      if (!items.length) {
        box.innerHTML = '<div class="empty small">' + KP.ui.icon('download') + '<div>' + t('还没有备份', 'No backups yet') + '</div></div>';
        return;
      }
      box.innerHTML = items
        .map(function (item) {
          return (
            '<div class="list-row"><span class="row-icon">' +
            KP.ui.icon('file') +
            '</span><span class="row-main"><span class="row-title">' +
            KP.ui.esc(item.name) +
            '</span><span class="row-sub">' +
            KP.ui.esc(KP.ui.fmtBytes(item.bytes) + ' · ' + KP.ui.fmtDate(item.mtime)) +
            '</span></span>' +
            '<button class="btn small ghost" data-act="backup-restore" data-name="' +
            KP.ui.esc(item.name) +
            '">' +
            t('恢复', 'Restore') +
            '</button>' +
            '<button class="icon-btn" data-act="backup-delete" data-name="' +
            KP.ui.esc(item.name) +
            '" aria-label="delete">' +
            KP.ui.icon('trash') +
            '</button></div>'
          );
        })
        .join('');
    } catch (error) {
      box.innerHTML = '<div class="hint">' + KP.ui.esc(error.message) + '</div>';
    }
  }

  async function createBackup(ctx) {
    var label = await KP.ui.input({
      title: t('新建备份', 'Create backup'),
      label: t('标签（可选）', 'Label (optional)'),
      value: 'manual',
      placeholder: 'manual',
      hint: t('会打包 config.toml、injector.toml 与 keybox.xml。', 'Bundles config.toml, injector.toml and keybox.xml.')
    });
    if (label === null) return;
    await ctx.withBusy(t('正在备份…', 'Creating backup…'), async function () {
      try {
        var result = await ctx.api.backupCreate(label || 'manual');
        KP.ui.toast(t('备份已创建：', 'Backup created: ') + (result.path || ''), 'success');
        ctx.renderView();
      } catch (error) {
        KP.ui.toast(error.message, 'error');
      }
    });
  }

  async function restoreBackup(ctx, name, root) {
    var ok = await KP.ui.confirm({
      title: t('恢复备份', 'Restore backup'),
      message:
        t('将用该备份覆盖当前的 config.toml、injector.toml 与 keybox.xml。恢复前会自动备份当前文件。恢复后建议重启 KeyMint。', 'This replaces the current config.toml, injector.toml and keybox.xml. Current files are backed up first. Restart KeyMint afterwards.') +
        '\n' +
        name,
      confirmLabel: t('恢复', 'Restore'),
      danger: true
    });
    if (!ok) return;
    await ctx.withBusy(t('正在恢复…', 'Restoring…'), async function () {
      try {
        var result = await ctx.api.backupRestore(name);
        KP.ui.toast(t('已恢复 ', 'Restored ') + (result.restored || '') + t(' 个文件', ' files'), 'success');
        await ctx.reload();
        ctx.banner(
          t('备份已恢复。建议重启 KeyMint，使恢复的身份与配置完全生效。', 'Backup restored. Restart KeyMint so the restored identity and configuration take full effect.'),
          'warn',
          t('重启 KeyMint', 'Restart KeyMint'),
          function () {
            ctx.restart('keymint');
          }
        );
      } catch (error) {
        KP.ui.toast(error.message, 'error');
      }
    });
  }

  async function deleteBackup(ctx, name, root) {
    var ok = await KP.ui.confirm({
      title: t('删除备份', 'Delete backup'),
      message: name,
      confirmLabel: t('删除', 'Delete'),
      danger: true
    });
    if (!ok) return;
    try {
      await ctx.api.backupDelete(name);
      KP.ui.toast(t('已删除', 'Deleted'), 'success');
      loadBackups(root, ctx);
    } catch (error) {
      KP.ui.toast(error.message, 'error');
    }
  }
})(window);