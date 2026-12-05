/* Application shell: loading, navigation, save queue, restart flow. */
(function (root) {
  'use strict';
  var KP = (root.KP = root.KP || {});
  var api = KP.bridge;
  var ui = KP.ui;
  var store = KP.store;
  var toml = KP.toml;

  var TABS = [
    { id: 'dashboard', icon: 'grid', zh: '概览', en: 'Home' },
    { id: 'scope', icon: 'list', zh: '作用域', en: 'Scope' },
    { id: 'config', icon: 'sliders', zh: '参数', en: 'Config' },
    { id: 'diag', icon: 'shield', zh: '诊断', en: 'Diag' },
    { id: 'keybox', icon: 'key', zh: '密钥箱', en: 'Keybox' },
    { id: 'tools', icon: 'wrench', zh: '工具', en: 'Tools' }
  ];

  var state = {
    tab: 'dashboard',
    booting: true,
    fatal: null,
    busy: 0,
    banner: null,
    refreshTimer: null,
    keyboxes: null
  };

  var current = { view: null, destroy: null };
  var saveChain = Promise.resolve();

  function clone(value) {
    return JSON.parse(JSON.stringify(value));
  }

  function sleep(ms) {
    return new Promise(function (resolve) {
      setTimeout(resolve, ms);
    });
  }

  function tabMeta(id) {
    for (var i = 0; i < TABS.length; i++) if (TABS[i].id === id) return TABS[i];
    return TABS[0];
  }

  function currentModel(which) {
    return which === 'injector' ? store.get().injector : store.get().config;
  }

  function queue(task) {
    var next = saveChain.then(task, task);
    saveChain = next.catch(function () {});
    return next;
  }

  // ---- banners ----------------------------------------------------------

  function renderBanner() {
    var host = document.getElementById('banner-host');
    if (!host) return;
    if (!state.banner) {
      host.innerHTML = '';
      return;
    }
    var banner = state.banner;
    host.innerHTML =
      '<div class="banner banner-' +
      (banner.tone || 'info') +
      '">' +
      '<div class="banner-text">' +
      ui.esc(banner.text) +
      '</div>' +
      (banner.actionLabel
        ? '<button class="btn small" data-banner-act="1">' + ui.esc(banner.actionLabel) + '</button>'
        : '') +
      (banner.dismissible !== false ? '<button class="icon-btn banner-close" aria-label="close">' + ui.icon('x') + '</button>' : '') +
      '</div>';
    var action = host.querySelector('[data-banner-act]');
    if (action && banner.action) {
      action.addEventListener('click', function () {
        banner.action();
      });
    }
    var close = host.querySelector('.banner-close');
    if (close) {
      close.addEventListener('click', function () {
        state.banner = null;
        renderBanner();
      });
    }
  }

  function banner(text, tone, actionLabel, action, dismissible) {
    state.banner = { text: text, tone: tone || 'info', actionLabel: actionLabel, action: action, dismissible: dismissible };
    renderBanner();
  }

  // ---- shell ------------------------------------------------------------

  function renderShell() {
    var nav = document.getElementById('tabbar');
    nav.innerHTML = TABS.map(function (tab) {
      var active = state.tab === tab.id ? ' active' : '';
      return (
        '<button class="tab' +
        active +
        '" data-tab="' +
        tab.id +
        '" role="tab" aria-selected="' +
        (state.tab === tab.id) +
        '">' +
        ui.icon(tab.icon) +
        '<span>' +
        t(tab.zh, tab.en) +
        '</span>' +
        '</button>'
      );
    }).join('');
    nav.querySelectorAll('[data-tab]').forEach(function (button) {
      button.addEventListener('click', function () {
        navigate(button.getAttribute('data-tab'));
      });
    });
    document.getElementById('btn-lang').textContent = t('中/EN', 'EN/中');
    document.getElementById('btn-lang').title = t('切换语言', 'Switch language');
    updateStatusDot();
  }

  function updateStatusDot() {
    var dot = document.getElementById('status-dot');
    var text = document.getElementById('subtitle');
    if (!dot || !text) return;
    var s = store.get().status || {};
    var alive = s.omk_installed === '1' && s.keymint_alive === '1';
    var missing = s.omk_installed !== '1';
    dot.className = 'dot ' + (missing ? 'dot-warn' : alive ? 'dot-ok' : 'dot-bad');
    if (missing) text.textContent = t('未检测到 ForgeKey', 'ForgeKey not found');
    else if (!alive) text.textContent = t('KeyMint 未运行', 'KeyMint is not running');
    else if (s.injected === '1') text.textContent = t('运行中 · keystore2 已注入', 'Running · keystore2 injected');
    else text.textContent = t('运行中 · 尚未注入', 'Running · not injected yet');
  }

  // ---- navigation -------------------------------------------------------

  function navigate(tabId) {
    if (!tabId || tabId === state.tab) return;
    if (current.destroy) {
      try {
        current.destroy();
      } catch (e) {}
      current.destroy = null;
    }
    state.tab = tabId;
    try {
      localStorage.setItem('kp.tab', tabId);
    } catch (e) {}
    renderShell();
    renderView();
    try {
      var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      window.scrollTo({ top: 0, behavior: reduce ? 'auto' : 'smooth' });
    } catch (e) {
      window.scrollTo(0, 0);
    }
  }

  function renderView() {
    var host = document.getElementById('view');
    if (current.destroy) {
      try {
        current.destroy();
      } catch (e) {}
      current.destroy = null;
    }
    var view = (KP.views || {})[state.tab];
    if (!view) {
      host.innerHTML = ui.empty('alert', t('页面不存在', 'Page not found'));
      return;
    }
    try {
      host.innerHTML = view.render(ctx);
    } catch (error) {
      console.error(error);
      host.innerHTML =
        '<div class="card"><div class="card-title">' +
        t('渲染失败', 'Render failed') +
        '</div><pre class="logbox">' +
        ui.esc(error && error.message ? error.message : String(error)) +
        '</pre></div>';
      return;
    }
    current.view = view;
    if (view.mount) {
      current.destroy = view.mount(host, ctx) || null;
    }
  }

  function refreshCurrent() {
    if (state.tab === 'dashboard' && current.view && current.view.update) {
      try {
        current.view.update(document.getElementById('view'), ctx);
      } catch (e) {
        console.error(e);
      }
    }
    updateStatusDot();
  }

  // ---- loading ----------------------------------------------------------

  async function loadAll(options) {
    options = options || {};
    if (state.booting) {
      document.getElementById('view').innerHTML = loadingHtml(t('正在读取配置…', 'Loading configuration…'));
    }
    try {
      await store.loadStatus();
      await loadKeyboxes(true);
      if (store.get().status.omk_data_exists !== '1') {
        store.get().loaded = true;
      } else {
        await store.load();
      }
    } catch (error) {
      state.fatal = error;
      renderFatal(error);
      return;
    }
    state.booting = false;
    renderShell();
    if (!options.keepView) renderView();
    updateStatusDot();
  }

  async function reloadAll() {
    banner(t('正在重新读取…', 'Reloading…'), 'info', null, null, false);
    await loadAll({ keepView: false });
    state.banner = null;
    renderBanner();
  }

  function loadingHtml(text) {
    return (
      '<div class="loading"><div class="spinner"></div><div class="loading-text">' +
      ui.esc(text) +
      '</div></div>'
    );
  }

  function renderFatal(error) {
    var message = error && error.message ? error.message : String(error);
    var host = document.getElementById('view');
    host.innerHTML =
      '<div class="fatal">' +
      '<div class="fatal-icon">' +
      ui.icon('alert') +
      '</div>' +
      '<h2>' +
      t('无法打开控制面板', 'Unable to open the panel') +
      '</h2>' +
      '<p>' +
      t('请确认模块已正确安装，并在 KernelSU/APatch 的 WebUI 中打开。', 'Make sure the module is installed and open this page inside the KernelSU/APatch WebUI.') +
      '</p>' +
      '<pre class="logbox">' +
      ui.esc(message) +
      '</pre>' +
      '<button class="btn primary" id="fatal-retry">' +
      t('重试', 'Retry') +
      '</button>' +
      '</div>';
    var retry = document.getElementById('fatal-retry');
    if (retry)
      retry.addEventListener('click', function () {
        state.fatal = null;
        state.booting = true;
        loadAll({});
      });
    renderBanner();
  }

  // ---- keybox data -------------------------------------------------------

  async function loadKeyboxes(force) {
    if (state.keyboxes && !force) return state.keyboxes;
    var s = store.get().status || {};
    var result = {
      tee: null,
      strongbox: null,
      contents: { tee: '', strongbox: '' },
      history: { tee: { count: 0, entries: [] }, strongbox: { count: 0, entries: [] } },
      expectedChain: 'auto',
      auto: { enabled: 0, interval_hours: 24, source: 'yurikey', next_run: 0, last_run: 0, last_result: 'never' }
    };
    try {
      result.tee = await api.keyboxStatus('tee');
    } catch (e) {}
    try {
      result.strongbox = await api.keyboxStatus('strongbox');
    } catch (e) {}
    try {
      var policy = await api.keyboxPolicy('get');
      result.expectedChain = policy.expected_chain || 'auto';
    } catch (e) {}
    try {
      var auto = await api.keyboxAuto('get');
      if (auto && (auto.enabled === '1' || auto.interval_hours || auto.source)) {
        result.auto = {
          enabled: auto.enabled === '1' ? 1 : 0,
          interval_hours: Number(auto.interval_hours) || 24,
          source: auto.source || 'yurikey',
          next_run: Number(auto.next_run) || 0,
          last_run: Number(auto.last_run) || 0,
          last_result: auto.last_result || 'never'
        };
      }
    } catch (e) {}
    try {
      result.history.tee = await api.keyboxHistory('tee');
    } catch (e) {}
    try {
      result.history.strongbox = await api.keyboxHistory('strongbox');
    } catch (e) {}
    if (result.tee && result.tee.exists === '1') {
      try {
        result.contents.tee = await api.read('keybox');
      } catch (e) {}
    }
    if (result.strongbox && result.strongbox.exists === '1') {
      try {
        result.contents.strongbox = await api.read('keybox_strongbox');
      } catch (e) {}
    }
    state.keyboxes = result;
    return result;
  }

  // ---- saving ------------------------------------------------------------

  async function applyInjector(mutator, options) {
    options = options || {};
    var target = store.get();
    var backup = clone(target.injector);
    try {
      mutator(target.injector);
      store.bump();
      return await queue(async function () {
        await store.saveInjector();
        if (options.toast !== false) ui.toast(t('已保存，新请求即时生效', 'Saved, applies to new requests'), 'success');
        if (options.banner !== false) {
          banner(
            t('已保存。作用域变化对新请求生效；如需干净边界，可重启 Injector。', 'Saved. Scope changes apply to new requests; restart the injector for a clean boundary.'),
            'ok',
            t('重启 Injector', 'Restart injector'),
            function () {
              ctx.restart('injector');
            }
          );
        }
        return true;
      });
    } catch (error) {
      target.injector = backup;
      ui.toast(error.message || String(error), 'error');
      if (options.reload !== false) renderView();
      return false;
    }
  }

  async function applyConfig(mutator, options) {
    options = options || {};
    var target = store.get();
    var backup = clone(target.config);
    var requirement = null;
    try {
      mutator(target.config);
      store.bump();
      requirement = store.restartRequirement();
      return await queue(async function () {
        await store.saveConfig();
        if (requirement && requirement.needReboot) {
          banner(
            t('已保存。该改动需要重启设备后才能完全生效（verified boot 取值从 random 切换回 auto）。', 'Saved. This change needs a device reboot to take full effect (verified boot switched from random back to auto).'),
            'warn'
          );
        } else if (requirement && requirement.needKeymintRestart) {
          banner(
            t('已保存。该改动需要重启 KeyMint 后生效。', 'Saved. Restart KeyMint for this change to take effect.'),
            'warn',
            t('立即重启 KeyMint', 'Restart KeyMint now'),
            function () {
              ctx.restart('keymint');
            }
          );
        } else if (requirement && requirement.hotPatchOnly) {
          ui.toast(t('已保存，补丁级别已热更新', 'Saved, patch levels hot-applied'), 'success');
        } else if (options.toast !== false) {
          ui.toast(t('已保存', 'Saved'), 'success');
        }
        return true;
      });
    } catch (error) {
      target.config = backup;
      ui.toast(error.message || String(error), 'error');
      if (options.reload !== false) renderView();
      return false;
    }
  }

  // ---- operations --------------------------------------------------------

  async function withBusy(message, task) {
    var overlay = ui.overlay();
    overlay.node.innerHTML =
      '<div class="busy-card"><div class="spinner"></div><div>' + ui.esc(message) + '</div></div>';
    overlay.open();
    state.busy++;
    try {
      return await task();
    } finally {
      state.busy--;
      overlay.close();
    }
  }

  async function restart(which) {
    var label =
      which === 'all'
        ? t('全部组件', 'everything')
        : which === 'keymint'
          ? 'KeyMint'
          : t('Injector（会重启 keystore2）', 'Injector (restarts keystore2)');
    var ok = await ui.confirm({
      title: t('重启 ', 'Restart ') + label,
      message:
        which === 'injector' || which === 'all'
          ? t('重启 Injector 会结束并重新拉起 keystore2，正在进行的密钥操作可能失败。', 'Restarting the injector stops and relaunches keystore2; in-flight key operations may fail.')
          : t('重启 KeyMint 会短暂中断密钥服务。', 'Restarting KeyMint briefly interrupts the key service.'),
      confirmLabel: t('重启', 'Restart'),
      danger: true
    });
    if (!ok) return;

    await withBusy(t('正在请求重启…', 'Requesting restart…'), async function () {
      var before = await store.loadStatus();
      try {
        await api.restart(which);
      } catch (error) {
        ui.toast(error.message, 'error');
        return;
      }
      var deadline = Date.now() + 35000;
      var success = false;
      while (Date.now() < deadline) {
        await sleep(1500);
        try {
          var now = await store.loadStatus();
        } catch (e) {
          continue;
        }
        if (which === 'keymint' || which === 'all') {
          var keymintChanged = now.keymint_pid !== before.keymint_pid && now.keymint_alive === '1';
          if (keymintChanged && which === 'keymint') success = true;
          if (keymintChanged && which === 'all' && (now.injected === '1' || now.keystore_pid !== before.keystore_pid)) success = true;
        }
        if (which === 'injector') {
          if (now.keystore_pid && now.keystore_pid !== before.keystore_pid) success = true;
        }
        if (success) break;
      }
      if (success) {
        ui.toast(t('重启完成', 'Restart finished'), 'success');
      } else {
        ui.toast(
          t('已发出重启请求，但暂未观察到进程变化；请稍后刷新或查看日志。', 'Restart was requested but no process change was observed yet. Refresh later or check the log.'),
          'warn'
        );
      }
      await store.loadStatus();
      updateStatusDot();
      refreshCurrent();
    });
    if (which !== 'keymint') {
      banner(t('Injector 已请求重启。若应用仍使用旧连接，请关闭并重新打开该应用。', 'Injector restart requested. Close and reopen affected apps if they keep the old connection.'), 'info', t('知道了', 'Got it'), function () {
        state.banner = null;
        renderBanner();
      });
    } else {
      state.banner = null;
      renderBanner();
    }
  }

  async function repairPermissions() {
    await withBusy(t('正在修复文件权限…', 'Fixing file permissions…'), async function () {
      try {
        var result = await api.permissions();
        if (result.ok === '1') ui.toast(t('权限已修复', 'Permissions repaired'), 'success');
        else ui.toast(t('OMK 数据目录不存在', 'OMK data directory is missing'), 'warn');
      } catch (error) {
        ui.toast(error.message, 'error');
      }
      await store.loadStatus();
      refreshCurrent();
    });
  }

  async function startDaemons() {
    var ok = await ui.confirm({
      title: t('启动 ForgeKey 守护进程', 'Start ForgeKey daemons'),
      message: t('仅在 KeyMint/Injector 守护进程已经停止时使用。正常情况下它由开机脚本启动。', 'Use this only when the KeyMint/Injector daemons are stopped. Normally they are started at boot.'),
      confirmLabel: t('启动', 'Start')
    });
    if (!ok) return;
    await withBusy(t('正在启动…', 'Starting…'), async function () {
      try {
        await api.startDaemons();
        ui.toast(t('已执行启动脚本', 'Start script executed'), 'success');
      } catch (error) {
        ui.toast(error.message, 'error');
      }
      await sleep(2000);
      await store.loadStatus();
      updateStatusDot();
      refreshCurrent();
    });
  }

  async function exportLog(name) {
    try {
      var result = await api.exportLog(name);
      ui.toast(t('已导出到 ', 'Exported to ') + (result.path || ''), 'success');
    } catch (error) {
      ui.toast(error.message, 'error');
    }
  }

  function setTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme);
    try {
      localStorage.setItem('kp.theme', theme);
    } catch (e) {}
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', theme === 'light' ? '#f5f7fb' : '#0b0f14');
  }

  function cycleTheme() {
    var order = ['auto', 'light', 'dark'];
    var now = document.documentElement.getAttribute('data-theme') || 'auto';
    var next = order[(order.indexOf(now) + 1) % order.length];
    setTheme(next);
    ui.toast(
      next === 'auto' ? t('跟随系统主题', 'Follow system theme') : next === 'light' ? t('浅色主题', 'Light theme') : t('深色主题', 'Dark theme'),
      'info'
    );
    return next;
  }

  async function fillDeviceFromSystem() {
    var output;
    try {
      var result = await api.exec(
        "for p in brand device product manufacturer model; do printf '%s\\n' \"$(getprop ro.product.$p)\"; done",
        10000
      );
      output = result.stdout.split('\n');
    } catch (error) {
      ui.toast(error.message, 'error');
      return;
    }
    var values = output.map(function (line) {
      return line.trim();
    });
    var ok = await ui.confirm({
      title: t('从系统读取设备标识', 'Read device identity from system'),
      message:
        t('将用系统属性填入 brand / device / product / manufacturer / model：\n', 'Fill brand / device / product / manufacturer / model from system properties:\n') +
        values.slice(0, 5).join(' / '),
      confirmLabel: t('填入', 'Fill')
    });
    if (!ok) return;
    await applyConfig(function (config) {
      config.device.brand = values[0] || config.device.brand;
      config.device.device = values[1] || config.device.device;
      config.device.product = values[2] || config.device.product;
      config.device.manufacturer = values[3] || config.device.manufacturer;
      config.device.model = values[4] || config.device.model;
    });
    renderView();
  }

  // ---- context -----------------------------------------------------------

  var ctx = {
    state: state,
    api: api,
    ui: ui,
    store: store,
    toml: toml,
    t: t,
    navigate: navigate,
    reload: reloadAll,
    renderView: renderView,
    banner: banner,
    clearBanner: function () {
      state.banner = null;
      renderBanner();
    },
    applyInjector: applyInjector,
    applyConfig: applyConfig,
    restart: restart,
    repairPermissions: repairPermissions,
    startDaemons: startDaemons,
    exportLog: exportLog,
    withBusy: withBusy,
    loadKeyboxes: loadKeyboxes,
    invalidateKeyboxes: function () {
      state.keyboxes = null;
    },
    cycleTheme: cycleTheme,
    setTheme: setTheme,
    fillDeviceFromSystem: fillDeviceFromSystem,
    openExternal: function (url) {
      api.exec("am start -a android.intent.action.VIEW -d " + api.quote(url), 8000).catch(function () {
        window.open(url, '_blank');
      });
    },
    currentModel: currentModel
  };
  root.KP.ctx = ctx;

  async function ensureFusion() {
    // Built into the ForgeKey module: webroot/action.sh already live there.
    return;
    var status = store.get().status || {};
    if (status.omk_installed !== '1') return;
    try {
      var fusion = await api.integrateStatus();
      // A target module that ships its own WebUI (for example the ITxiao6666
      // fork) cannot be fused and should not be modified.
      if (fusion.omk_webroot_exists === '1' && fusion.enabled !== '1') return;
      if (fusion.supported === '1' && fusion.enabled !== '1' && fusion.disabled !== '1') {
        await api.integrate('on');
      }
    } catch (e) {
      // A real webroot/action.sh in OMK is a valid reason to stay unfused.
    }
  }

  // ---- boot --------------------------------------------------------------

  function bindToolbar() {
    document.getElementById('btn-refresh').addEventListener('click', function () {
      reloadAll();
    });
    document.getElementById('btn-lang').addEventListener('click', function () {
      KP.i18n.set(KP.i18n.get() === 'zh' ? 'en' : 'zh');
      document.documentElement.lang = KP.i18n.get() === 'zh' ? 'zh-CN' : 'en';
      renderShell();
      renderView();
      updateStatusDot();
      renderBanner();
    });
    var themeBtn = document.getElementById('btn-theme');
    if (themeBtn)
      themeBtn.addEventListener('click', function () {
        cycleTheme();
      });
  }

  async function boot() {
    var requested = null;
    try {
      requested = new URLSearchParams(location.search).get('tab');
    } catch (e) {}
    try {
      state.tab = requested || localStorage.getItem('kp.tab') || 'dashboard';
    } catch (e) {
      state.tab = requested || 'dashboard';
    }
    if (!tabMeta(state.tab)) state.tab = 'dashboard';
    var theme = 'auto';
    try {
      theme = localStorage.getItem('kp.theme') || 'auto';
    } catch (e) {}
    setTheme(theme);
    KP.i18n.lang = KP.i18n.lang || 'zh';
    document.documentElement.lang = KP.i18n.get() === 'zh' ? 'zh-CN' : 'en';
    bindToolbar();
    renderShell();
    api.edgeToEdge();

    if (!api.available()) {
      state.booting = false;
      renderFatal(
        new Error(
          t(
            '当前页面不在 KernelSU / APatch 的 WebUI 环境中，无法执行特权命令。请从模块页打开 WebUI（或安装 KSU WebUI Standalone / MMRL）。',
            'This page is not running inside a KernelSU / APatch WebUI, so privileged commands are unavailable. Open it from the module page (or install KSU WebUI Standalone / MMRL).'
          )
        )
      );
      return;
    }

    if (!document.getElementById('view').innerHTML) {
      document.getElementById('view').innerHTML = loadingHtml(t('正在读取状态…', 'Loading status…'));
    }
    await loadAll({});
    if (state.fatal) return;
    refreshCurrent();
    ensureFusion().then(function () {
      return store.loadStatus();
    }).then(function () {
      updateStatusDot();
    }).catch(function () {});

    state.refreshTimer = setInterval(async function () {
      if (document.hidden) return;
      try {
        await store.loadStatus();
        updateStatusDot();
        refreshCurrent();
      } catch (e) {}
    }, 20000);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})(window);