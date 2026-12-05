/* Scope page: scoop / deny lists and the safety filter switches. */
(function (root) {
  'use strict';
  var KP = (root.KP = root.KP || {});
  KP.views = KP.views || {};

  var V = {
    list: 'scoop',
    query: '',
    showSystem: false,
    loading: false,
    apps: { user: null, system: null },
    info: Object.create(null),
    trickystore: null,
    limit: 80,
    loadedAt: 0,
    systemLoadedAt: 0,
    loadToken: 0
  };

  var QUICK = [
    'com.google.android.gms',
    'com.android.vending',
    'com.google.android.gsf',
    'io.github.vvb2060.keyattestation'
  ];

  function currentList(ctx) {
    var model = ctx.store.get().injector;
    return V.list === 'scoop' ? model.scoop : model.filter.deny_packages;
  }

  function setList(ctx, list, options) {
    var normalized = ctx.store.normalizePackages(list);
    var kind = V.list;
    return ctx.applyInjector(function (model) {
      if (kind === 'scoop') model.scoop = normalized;
      else model.filter.deny_packages = normalized;
    }, options || {});
  }

  function installedSet() {
    var set = Object.create(null);
    ['user', 'system'].forEach(function (kind) {
      (V.apps[kind] || []).forEach(function (pkg) {
        set[pkg] = kind;
      });
    });
    return set;
  }

  function labelOf(pkg) {
    var info = V.info[pkg];
    return info && info.appLabel && info.appLabel !== pkg ? info.appLabel : pkg;
  }

  function isSelected(ctx, pkg) {
    return currentList(ctx).indexOf(pkg) >= 0;
  }

  function avatar(pkg) {
    var initial = (labelOf(pkg) || pkg).replace(/^[^A-Za-z0-9\u4e00-\u9fa5]+/, '').charAt(0).toUpperCase() || '?';
    return (
      '<span class="app-icon"><span class="app-fallback">' +
      KP.ui.esc(initial) +
      '</span><img class="app-img" alt="" loading="lazy" onerror="this.style.display=\'none\'" src="ksu://icon/' +
      encodeURIComponent(pkg) +
      '"></span>'
    );
  }

  function row(ctx, pkg, options) {
    var ui = KP.ui;
    var selected = options.selected;
    var status = options.status;
    return (
      '<button class="app-row' +
      (selected ? ' selected' : '') +
      '" data-pkg="' +
      ui.esc(pkg) +
      '" role="checkbox" aria-checked="' +
      (selected ? 'true' : 'false') +
      '">' +
      avatar(pkg) +
      '<span class="app-main"><span class="app-name">' +
      ui.esc(labelOf(pkg)) +
      '</span><span class="app-pkg">' +
      ui.esc(pkg) +
      '</span></span>' +
      (status ? '<span class="app-flag">' + status + '</span>' : '') +
      '<span class="switch" aria-hidden="true" aria-checked="' +
      (selected ? 'true' : 'false') +
      '"><span class="knob"></span></span>' +
      '</button>'
    );
  }

  function visiblePackages(ctx, installed) {
    var list = currentList(ctx).slice();
    var seen = Object.create(null);
    var all = [];

    function push(pkg) {
      if (!pkg || seen[pkg]) return;
      seen[pkg] = true;
      all.push(pkg);
    }
    list.forEach(push);
    (V.apps.user || []).forEach(push);
    if (V.showSystem) (V.apps.system || []).forEach(push);
    QUICK.forEach(function (pkg) {
      if (installed[pkg]) push(pkg);
    });

    var query = V.query.trim().toLowerCase();
    var selectedMap = Object.create(null);
    list.forEach(function (pkg) {
      selectedMap[pkg] = true;
    });

    return all
      .filter(function (pkg) {
        if (!query) return true;
        return pkg.toLowerCase().indexOf(query) >= 0 || labelOf(pkg).toLowerCase().indexOf(query) >= 0;
      })
      .sort(function (a, b) {
        var sa = selectedMap[a] ? 0 : 1;
        var sb = selectedMap[b] ? 0 : 1;
        if (sa !== sb) return sa - sb;
        return labelOf(a).localeCompare(labelOf(b));
      });
  }

  function renderList(ctx, installed) {
    var ui = KP.ui;
    var list = currentList(ctx);
    var packages = visiblePackages(ctx, installed);
    if (!packages.length) {
      return ui.empty('search', t('没有匹配的应用', 'No matching app'), t('换个关键词，或显示系统应用。', 'Try another keyword or show system apps.'));
    }
    var shown = packages.slice(0, V.limit);
    var html = shown
      .map(function (pkg) {
        var selected = list.indexOf(pkg) >= 0;
        var status = '';
        if (!installed[pkg]) status = selected ? t('未安装', 'not installed') : '';
        else if (installed[pkg] === 'system') status = t('系统', 'system');
        return row(ctx, pkg, { selected: selected, status: status });
      })
      .join('');
    if (packages.length > shown.length) {
      html +=
        '<button class="btn ghost more-btn" data-act="more">' +
        t('显示更多（剩余 ', 'Show more (') +
        (packages.length - shown.length) +
        t(' 个）', ' left)') +
        '</button>';
    }
    return html;
  }


  function sysctxCard(ctx) {
    var ui = KP.ui;
    var pairs = ctx.store.get().injector.filter.system_app_contexts || [];
    var rows = pairs.length
      ? pairs
          .map(function (pair, index) {
            return (
              '<div class="pair-line" data-sysctx-row data-index="' + index + '">' +
              '<input class="input mono" data-sysctx-slot="name" value="' + ui.esc(pair.name) + '" placeholder="com.oplus.engineermode" spellcheck="false">' +
              '<input class="input mono" data-sysctx-slot="value" value="' + ui.esc(pair.value) + '" placeholder="u:r:engineermode_app:s0" spellcheck="false">' +
              '<button class="icon-btn tiny" type="button" data-act="sysctx-del" data-index="' + index + '" aria-label="remove">' + ui.icon('trash') + '</button>' +
              '</div>'
            );
          })
          .join('')
      : '<div class="hint">' + t('为空＝不放行任何系统进程。', 'Empty means no system process is exempted.') + '</div>';
    var body =
      '<div class="field-head"><span class="field-label">' + t('厂商诊断进程例外', 'Vendor diagnostic processes') + '<span class="badge">' + t('精确进程名 + SID 同时匹配', 'exact name + SID') + '</span>' + '</div>' +
      '<div class="hint mono">' + t('进程名 → Binder SELinux SID', 'process name → Binder SELinux SID') + '</div>' +
      rows +
      '<button class="btn small" type="button" data-act="sysctx-add" style="margin-top:10px">' + ui.icon('plus') + t('添加例外进程', 'Add exception') + '</button>' +
      '<div class="note">' + ui.icon('info') + '<div>' +
      t(
        '仅放行 UID 1000 的进程，且要求：进程名精确匹配、所在 domain 以 _app 结尾、调用方 SID 与表内值完全匹配、该包仍在 scoop 里且没有被 deny。用于让工程模式一类系统自检进程能继续调用 KeyMint。改完对新请求生效，重启 Injector 可拿到干净边界。',
        'Only UID 1000 processes are exempted, and only when the process name matches exactly, its domain ends in _app, the caller SID equals the table value, and the package is still scooped and not denied. This keeps engineering-mode style self-tests able to call KeyMint. Applies to new requests; restart the injector for a clean boundary.'
      ) +
      '</div></div>';
    return (
      '<div class="card">' +
      '<div class="card-title">' +
      ui.icon('wrench') +
      '<span>' +
      t('系统进程例外', 'System process exemptions') +
      '</span></div>' +
      body +
      '</div>'
    );
  }

  function filterCard(ctx) {
    var model = ctx.store.get().injector;
    var ui = KP.ui;
    return (
      '<div class="card">' +
      '<div class="card-title">' +
      ui.icon('shield') +
      '<span>' +
      t('过滤与路由', 'Filter & routing') +
      '</span></div>' +
      switchRow('injector.main.enabled', model.main.enabled, t('启用注入', 'Enable injection'), t('总开关。关闭后所有请求回到 System。', 'Master switch. When off, every request goes to System.'), false) +
      switchRow('injector.filter.enabled', model.filter.enabled, t('启用过滤', 'Enable filter'), t('关闭会放行所有应用，可能破坏系统。', 'Disabling lets every app through and can break the system.'), true) +
      switchRow('injector.filter.block_android_package', model.filter.block_android_package, t('拦截 Android 标识', 'Block Android identity'), t('拒绝 android 及 android.* 的调用者，建议开启。', 'Reject android / android.* callers. Keep enabled.'), false) +
      switchRow('injector.filter.allow_unknown_package', model.filter.allow_unknown_package, t('放行未知包名', 'Allow unknown packages'), t('无法解析包名的调用者也放行，默认关闭。', 'Allow callers whose package cannot be resolved. Off by default.'), true) +
      '</div>'
    );
  }

  function switchRow(key, checked, title, sub, warn) {
    var ui = KP.ui;
    return (
      '<div class="switch-row' +
      (warn ? ' switch-warn' : '') +
      '"><div class="switch-main"><div class="row-title">' +
      ui.esc(title) +
      '</div><div class="hint">' +
      ui.esc(sub) +
      '</div></div>' +
      '<button class="switch" role="switch" aria-checked="' +
      (checked ? 'true' : 'false') +
      '" data-toggle-key="' +
      key +
      '"><span class="knob"></span></button></div>'
    );
  }

  function header(ctx) {
    var model = ctx.store.get().injector;
    var scoopN = model.scoop.length;
    var denyN = model.filter.deny_packages.length;
    return (
      '<div class="page-head"><div><h2>' +
      t('作用域', 'Scope') +
      '</h2><p class="muted">' +
      t('决定哪些应用使用 OMK。修改即时生效于新请求。', 'Choose which apps use OMK. Changes apply to new requests.') +
      '</p></div></div>' +
      '<div class="segmented" role="tablist">' +
      '<button class="segment' +
      (V.list === 'scoop' ? ' active' : '') +
      '" data-list="scoop" role="tab">' +
      t('允许', 'Allow') +
      ' <span class="count">' +
      scoopN +
      '</span></button>' +
      '<button class="segment' +
      (V.list === 'deny' ? ' active' : '') +
      '" data-list="deny" role="tab">' +
      t('排除', 'Deny') +
      ' <span class="count">' +
      denyN +
      '</span></button>' +
      '</div>'
    );
  }

  function toolbar(ctx) {
    var ui = KP.ui;
    return (
      '<div class="toolbar">' +
      '<label class="search"><span>' +
      ui.icon('search') +
      '</span><input id="scope-search" type="search" placeholder="' +
      t('搜索名称或包名', 'Search name or package') +
      '" value="' +
      ui.esc(V.query) +
      '"></label>' +
      '<button class="btn small ghost" data-act="add">' +
      ui.icon('plus') +
      t('手动添加', 'Add') +
      '</button>' +
      '</div>' +
      '<div class="chips-row">' +
      '<button class="chip-btn' +
      (V.showSystem ? ' active' : '') +
      '" data-act="toggle-system">' +
      t('系统应用', 'System apps') +
      '</button>' +
      (V.trickystore
        ? '<button class="chip-btn" data-act="import-ts">' + t('从 TrickyStore 导入', 'Import from TrickyStore') + '</button>'
        : '') +
      '<button class="chip-btn danger" data-act="clear">' +
      t('清空', 'Clear') +
      '</button>' +
      '<button class="chip-btn" data-act="select-all" title="' +
      t('添加当前显示的全部应用', 'Add every app currently shown') +
      '">' +
      t('全选', 'Select all') +
      '</button>' +
      '<button class="chip-btn" data-act="deselect-all" title="' +
      t('从列表移除当前显示的应用', 'Remove every app currently shown') +
      '">' +
      t('一键取消', 'Clear shown') +
      '</button>' +
      '</div>'
    );
  }

  function note() {
    return (
      '<div class="note">' +
      KP.ui.icon('info') +
      '<div>' +
      t(
        '同一 UID 下只要有一个包在作用域内，整个共享身份都会被放行；排除名单会否决整个身份。列表使用精确包名，不支持通配符。',
        'If any package sharing a UID is scooped, the whole shared identity is allowed; the deny list rejects the entire identity. Entries are exact package names, no wildcards.'
      ) +
      '</div></div>'
    );
  }

  KP.views.scope = {
    render: function (ctx) {
      var ui = KP.ui;
      if (!ctx.store.get().files.injector) {
        return (
          '<section class="page">' +
          ui.empty('alert', t('injector.toml 不存在', 'injector.toml does not exist'), t('请先启动一次 ForgeKey 或重启设备。', 'Start ForgeKey once or reboot the device.')) +
          '</section>'
        );
      }
      var list = currentList(ctx);
      var packages = visiblePackages(ctx, installedSet());
      return (
        '<section class="page">' +
        header(ctx) +
        filterCard(ctx) +
        sysctxCard(ctx) +
        toolbar(ctx) +
        '<div class="list-meta"><span id="scope-count">' +
        list.length +
        '</span> ' +
        (V.list === 'scoop' ? t('个应用使用 OMK', 'apps use OMK') : t('个应用被排除', 'apps denied')) +
        (V.loading ? '<span class="inline-loading"><span class="spinner small"></span>' + t('正在读取应用…', 'Loading apps…') + '</span>' : '') +
        '</div>' +
        '<div class="app-list" id="scope-list">' +
        (packages.length
          ? renderList(ctx, installedSet())
          : !V.apps.user || V.loading
            ? '<div class="loading small-loading"><div class="spinner"></div><div class="loading-text">' + t('正在读取应用…', 'Loading apps…') + '</div></div>'
            : ui.empty('search', t('没有匹配的应用', 'No matching app'))) +
        '</div>' +
        note() +
        '</section>'
      );
    },

    mount: function (root, ctx) {
      bind(root, ctx);
      loadPackages(ctx, root, false);
      detectTrickyStore(ctx, root);
    }
  };

  function bind(root, ctx) {
    var ui = KP.ui;
    root.onclick = function (event) {
      var rowEl = event.target.closest('.app-row');
      if (rowEl) {
        togglePackage(ctx, root, rowEl.getAttribute('data-pkg'), rowEl);
        return;
      }
      var listBtn = event.target.closest('[data-list]');
      if (listBtn) {
        V.list = listBtn.getAttribute('data-list');
        V.limit = 80;
        rerender(root, ctx);
        return;
      }
      var toggle = event.target.closest('[data-toggle-key]');
      if (toggle) {
        toggleSwitch(ctx, toggle);
        return;
      }
      var act = event.target.closest('[data-act]');
      if (!act) return;
      var action = act.getAttribute('data-act');
      if (action === 'toggle-system') {
        V.showSystem = !V.showSystem;
        rerender(root, ctx);
        if (V.showSystem) loadPackages(ctx, root, true);
      } else if (action === 'more') {
        V.limit += 80;
        var listEl = root.querySelector('#scope-list');
        if (listEl) {
          listEl.innerHTML = renderList(ctx, installedSet());
          wireIcons(listEl);
        }
      } else if (action === 'add') {
        addManual(ctx, root);
      } else if (action === 'select-all') {
        selectAllVisible(ctx, root);
      } else if (action === 'deselect-all') {
        deselectVisible(ctx, root);
      } else if (action === 'clear') {
        clearList(ctx, root);
      } else if (action === 'import-ts') {
        importTrickyStore(ctx, root);
      } else if (action === 'sysctx-add') {
        var pairs = (ctx.store.get().injector.filter.system_app_contexts || []).slice();
        pairs.push({ name: '', value: '' });
        ctx.applyInjector(function (model) {
          model.filter.system_app_contexts = pairs;
        }, { banner: false, toast: false }).then(function (ok) {
          if (ok) rerender(root, ctx);
        });
      } else if (action === 'sysctx-del') {
        var index = Number(act.getAttribute('data-index'));
        var list = (ctx.store.get().injector.filter.system_app_contexts || []).slice();
        list.splice(index, 1);
        ctx.applyInjector(function (model) {
          model.filter.system_app_contexts = list;
        }, { banner: false, toast: false }).then(function (ok) {
          if (ok) rerender(root, ctx);
        });
      }
    };

    root.onchange = function (event) {
      var input = event.target.closest('[data-sysctx-slot]');
      if (!input) return;
      var rows = root.querySelectorAll('[data-sysctx-row]');
      var pairs = [];
      rows.forEach(function (rowEl) {
        var name = rowEl.querySelector('[data-sysctx-slot="name"]').value.trim();
        var value = rowEl.querySelector('[data-sysctx-slot="value"]').value.trim();
        if (name || value) pairs.push({ name: name, value: value });
      });
      var bad = null;
      pairs.forEach(function (pair) {
        if (!bad && !/^[A-Za-z][A-Za-z0-9_]*(\.(?:[A-Za-z0-9_]+))?$/.test(pair.name)) bad = t('进程名不合法', 'Invalid process name') + ': ' + pair.name;
        if (!bad && !/^u:r:[A-Za-z0-9_][A-Za-z0-9_.-]*:s0(?::[A-Za-z0-9_]+)*$/.test(pair.value)) bad = 'SID ' + t('格式不合法', 'is invalid') + ': ' + pair.value;
      });
      var errorBox = input.closest('[data-sysctx-row]').querySelector('.field-error');
      if (!bad && !errorBox && input.closest('[data-sysctx-row]')) {
        var box = document.createElement('div');
        box.className = 'field-error';
        box.hidden = true;
        input.closest('[data-sysctx-row]').appendChild(box);
        errorBox = box;
      }
      if (bad) {
        input.classList.add('invalid');
        if (errorBox) {
          errorBox.textContent = bad;
          errorBox.hidden = false;
        }
        return;
      }
      input.classList.remove('invalid');
      if (errorBox) errorBox.hidden = true;
      ctx.applyInjector(function (model) {
        model.filter.system_app_contexts = pairs;
      }, { banner: false, toast: false });
    };

    root.oninput = function (event) {
      if (!event.target || event.target.id !== 'scope-search') return;
      V.query = event.target.value;
      V.limit = 80;
      var listEl = root.querySelector('#scope-list');
      if (listEl) listEl.innerHTML = renderList(ctx, installedSet());
      wireIcons(listEl);
    };

    wireIcons(root);
  }

  function wireIcons(scope) {
    if (!scope) return;
    scope.querySelectorAll('.app-img').forEach(function (img) {
      if (img.dataset.bound) return;
      img.dataset.bound = '1';
      img.addEventListener('error', function () {
        img.style.display = 'none';
        var fallback = img.parentNode.querySelector('.app-fallback');
        if (fallback) fallback.style.display = 'flex';
      });
    });
  }

  function rerender(root, ctx) {
    root.innerHTML = KP.views.scope.render(ctx);
    wireIcons(root);
  }

  async function loadPackages(ctx, root, includeSystem) {
    var token = ++V.loadToken;
    V.loading = true;
    try {
      var stale = Date.now() - V.loadedAt > 60000;
      if (!V.apps.user || stale) {
        V.apps.user = await ctx.api.listPackages('user');
        V.loadedAt = Date.now();
      }
      // Always resolve the system list so an installed system app in scoop is
      // not mislabelled as "not installed"; rows are still hidden unless the
      // system switch is on.
      if (!V.apps.system || Date.now() - V.systemLoadedAt > 60000) {
        V.apps.system = await ctx.api.listPackages('system');
        V.systemLoadedAt = Date.now();
      }

      var needed = (V.apps.user || [])
        .concat(includeSystem ? V.apps.system || [] : [])
        .concat(currentList(ctx))
        .filter(function (pkg, index, all) {
          return all.indexOf(pkg) === index && !V.info[pkg];
        });
      if (needed.length) {
        var infos = await ctx.api.packagesInfo(needed);
        infos.forEach(function (info) {
          if (info && info.packageName) V.info[info.packageName] = info;
        });
      }
    } catch (error) {
      console.error(error);
      if (token === V.loadToken) {
        V.apps.user = V.apps.user || [];
        KP.ui.toast(error.message || String(error), 'error');
      }
    }
    if (token !== V.loadToken) return;
    V.loading = false;
    var installed = installedSet();
    var listContainer = root.querySelector('#scope-list');
    if (listContainer) {
      listContainer.innerHTML = renderList(ctx, installed);
      wireIcons(listContainer);
    }
    var count = root.querySelector('#scope-count');
    if (count) count.textContent = currentList(ctx).length;
    var loadingLabel = root.querySelector('.inline-loading');
    if (loadingLabel) loadingLabel.remove();
  }

  function togglePackage(ctx, root, pkg, rowEl) {
    var list = currentList(ctx).slice();
    var index = list.indexOf(pkg);
    if (index >= 0) list.splice(index, 1);
    else list.push(pkg);

    var selected = index < 0;
    rowEl.classList.toggle('selected', selected);
    rowEl.setAttribute('aria-checked', selected ? 'true' : 'false');
    var visual = rowEl.querySelector('.switch');
    if (visual) visual.setAttribute('aria-checked', selected ? 'true' : 'false');
    var count = root.querySelector('#scope-count');
    if (count) count.textContent = list.length;

    setList(ctx, list, { banner: false }).then(function (ok) {
      if (!ok) {
        rerender(root, ctx);
        KP.views.scope.mount(root, ctx);
      }
    });
  }

  async function toggleSwitch(ctx, button) {
    var key = button.getAttribute('data-toggle-key');
    var next = button.getAttribute('aria-checked') !== 'true';
    var parts = key.split('.');
    var model = parts[0] === 'injector' ? ctx.store.get().injector : ctx.store.get().config;
    var currentValue = parts.length === 3 ? model[parts[1]][parts[2]] : model[parts[1]];
    if (parts[0] !== 'injector') return;

    var dangerousOff =
      !next && (key === 'injector.filter.enabled' || key === 'injector.main.enabled' || key === 'injector.filter.block_android_package');
    var dangerousOn = next && key === 'injector.filter.allow_unknown_package';
    if (dangerousOff || dangerousOn) {
      var message;
      if (key === 'injector.main.enabled') message = t('关闭注入后，所有应用都会回落到 System KeyMint。', 'With injection off, every app falls back to the System KeyMint.');
      else if (key === 'injector.filter.enabled') message = t('关闭过滤后，任何应用都能使用 OMK，可能破坏解锁或应用存储。', 'Without the filter, any app can use OMK and may break unlocking or app storage.');
      else if (key === 'injector.filter.block_android_package') message = t('关闭后，核心 Android 身份也可能被路由到 OMK。', 'With this off, even core Android identities may be routed to OMK.');
      else message = t('无法解析包名的调用者也会被放行，默认不应开启。', 'Callers whose package cannot be resolved will be allowed. This should normally stay off.');
      var ok = await KP.ui.confirm({
        title: t('确认修改安全开关？', 'Change a safety switch?'),
        message: message,
        confirmLabel: t('仍然修改', 'Change anyway'),
        danger: true
      });
      if (!ok) return;
    }

    button.setAttribute('aria-checked', next ? 'true' : 'false');
    var ok2 = await ctx.applyInjector(function (model) {
      if (parts.length === 3) model[parts[1]][parts[2]] = next;
      else model[parts[1]] = next;
    });
    if (!ok2) button.setAttribute('aria-checked', currentValue ? 'true' : 'false');
  }

  async function addManual(ctx, root) {
    var value = await KP.ui.input({
      title: t('添加包名', 'Add package name'),
      label: t('精确包名', 'Exact package name'),
      placeholder: 'com.example.app',
      hint: t('不支持通配符；未安装的包也可以先加入。', 'No wildcards. Packages that are not installed can be added too.'),
      validate: function (text) {
        if (!text) return t('请输入包名', 'Enter a package name');
        if (!ctx.store.packageValid(text)) return t('包名格式不正确', 'Invalid package name');
        return '';
      }
    });
    if (!value) return;
    var list = currentList(ctx).slice();
    if (list.indexOf(value) >= 0) {
      KP.ui.toast(t('已经在列表中', 'Already in the list'), 'info');
      return;
    }
    list.push(value);
    var ok = await setList(ctx, list);
    if (ok) rerender(root, ctx);
  }

  async function selectAllVisible(ctx, root) {
    var visible = visiblePackages(ctx, installedSet());
    var list = currentList(ctx).slice();
    visible.forEach(function (pkg) {
      if (list.indexOf(pkg) < 0) list.push(pkg);
    });
    if (list.length === currentList(ctx).length) {
      KP.ui.toast(t('当前显示的应用已全部选中', 'Everything shown is already selected'), 'info');
      return;
    }
    if (await setList(ctx, list, { banner: false })) {
      rerender(root, ctx);
      KP.ui.toast(t('已全选当前列表', 'Selected everything shown'), 'success');
    }
  }

  async function deselectVisible(ctx, root) {
    var visible = visiblePackages(ctx, installedSet());
    var set = Object.create(null);
    visible.forEach(function (pkg) {
      set[pkg] = true;
    });
    var list = currentList(ctx).filter(function (pkg) {
      return !set[pkg];
    });
    if (list.length === currentList(ctx).length) {
      KP.ui.toast(t('当前显示的应用都未被选中', 'Nothing shown is selected'), 'info');
      return;
    }
    if (await setList(ctx, list, { banner: false })) {
      rerender(root, ctx);
    }
  }

  async function clearList(ctx, root) {
    var ok = await KP.ui.confirm({
      title: t('清空列表', 'Clear the list'),
      message:
        V.list === 'scoop'
          ? t('清空后不再有应用使用 OMK，所有请求回到 System。', 'No app will use OMK; every request goes back to System.')
          : t('清空排除名单不会改变作用域。', 'Clearing the deny list does not change the allow list.'),
      confirmLabel: t('清空', 'Clear'),
      danger: true
    });
    if (!ok) return;
    if (await setList(ctx, [])) rerender(root, ctx);
  }

  async function importTrickyStore(ctx, root) {
    var text;
    try {
      text = await ctx.api.readAny('/data/adb/tricky_store/target.txt');
    } catch (error) {
      KP.ui.toast(t('读取 target.txt 失败', 'Failed to read target.txt'), 'error');
      return;
    }
    var packages = text
      .split('\n')
      .map(function (line) {
        return line.trim();
      })
      .filter(function (line) {
        return line && line.charAt(0) !== '#';
      })
      .map(function (line) {
        return line.replace(/[!?]$/, '');
      })
      .filter(function (pkg) {
        return ctx.store.packageValid(pkg);
      });
    if (!packages.length) {
      KP.ui.toast(t('target.txt 中没有可导入的包名', 'No importable package in target.txt'), 'warn');
      return;
    }
    var ok = await KP.ui.confirm({
      title: t('导入 TrickyStore 作用域', 'Import TrickyStore targets'),
      message: t('将导入 ', 'Import ') + packages.length + t(' 个包名到', ' packages into the ') + (V.list === 'scoop' ? t('允许列表', 'allow list') : t('排除列表', 'deny list')) + '。',
      confirmLabel: t('导入', 'Import')
    });
    if (!ok) return;
    var merged = currentList(ctx).slice();
    packages.forEach(function (pkg) {
      if (merged.indexOf(pkg) < 0) merged.push(pkg);
    });
    if (await setList(ctx, merged)) rerender(root, ctx);
  }

  async function detectTrickyStore(ctx, root) {
    try {
      await ctx.api.readAny('/data/adb/tricky_store/target.txt');
      V.trickystore = true;
      var chips = root.querySelector('.chips-row');
      if (chips && !chips.querySelector('[data-act="import-ts"]')) {
        var button = document.createElement('button');
        button.className = 'chip-btn';
        button.setAttribute('data-act', 'import-ts');
        button.textContent = t('从 TrickyStore 导入', 'Import from TrickyStore');
        chips.insertBefore(button, chips.querySelector('[data-act="clear"]'));
      }
    } catch (e) {
      V.trickystore = false;
    }
  }
})(window);