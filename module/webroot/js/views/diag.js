/* Diagnostics page: drives the omkctl CLI shipped with OhMyKeymint. */
(function (root) {
  'use strict';
  var KP = (root.KP = root.KP || {});
  KP.views = KP.views || {};

  var V = {
    args: ['status', '--json'],
    title: 'status --json',
    out: '',
    exit: null,
    summary: null,
    error: '',
    busy: false
  };

  function pretty(text) {
    var raw = String(text || '').trim();
    if (!raw) return '';
    try {
      return JSON.stringify(JSON.parse(raw), null, 2);
    } catch (error) {
      return raw;
    }
  }

  function summaryOf(text) {
    try {
      var doc = JSON.parse(text);
      if (doc && doc.summary) return doc.summary;
    } catch (error) {}
    return null;
  }

  function summaryChips() {
    var s = V.summary;
    if (!s) return '';
    var parts = [
      ['pass', s.pass, 'ok'],
      ['warn', s.warn, 'warn'],
      ['fail', s.fail, 'bad'],
      ['skip', s.skip, 'muted']
    ];
    return (
      '<div class="diag-summary">' +
      parts
        .map(function (part) {
          return '<span class="diag-chip diag-' + part[2] + '">' + part[0] + ' ' + (part[1] == null ? 0 : part[1]) + '</span>';
        })
        .join('') +
      '</div>'
    );
  }

  function outputBlock() {
    if (V.busy) {
      return '<div class="loading small-loading"><div class="spinner"></div><div class="loading-text">' + t('正在执行…', 'Running…') + '</div></div>';
    }
    if (V.error) {
      return '<div class="note note-bad">' + KP.ui.icon('alert') + '<div>' + KP.ui.esc(V.error) + '</div></div>';
    }
    if (!V.out) {
      return '<div class="hint">' + t('选一个命令运行，结果按 schema 1 原样显示。', 'Run a command; output is shown as schema 1 JSON.') + '</div>';
    }
    return (
      summaryChips() +
      '<div class="diag-meta">' +
      KP.ui.esc(V.title) +
      (V.exit == null ? '' : ' · exit ' + V.exit) +
      '</div>' +
      '<pre class="diag-out" id="diag-out">' +
      KP.ui.esc(V.out) +
      '</pre>'
    );
  }

  function renderPage() {
    var ui = KP.ui;
    return (
      '<section class="page">' +
      '<div class="page-head"><div><h2>' + t('诊断', 'Diagnostics') + '</h2><p class="muted">' +
      t('直接调用模块自带的 omkctl，只读，不改配置。', 'Runs the module\'s own omkctl. Read-only, never edits config.') +
      '</p></div></div>' +
      '<div class="card"><div class="diag-body">' +
      '<div class="diag-actions">' +
      '<button class="btn small" type="button" data-diag="status">' + ui.icon('info') + 'status</button>' +
      '<button class="btn small" type="button" data-diag="doctor">' + ui.icon('shield') + 'doctor</button>' +
      '<button class="btn small" type="button" data-diag="surface">' + ui.icon('search') + 'surface</button>' +
      '<button class="btn small" type="button" data-diag="keybox">' + ui.icon('key') + 'keybox</button>' +
      '<button class="btn small" type="button" data-diag="status-deep">' + ui.icon('refresh') + 'status --deep</button>' +
      '</div>' +
      '<div class="hint">' +
      t(
        'status 看守护进程与注入器；doctor 做完整检查并按结果返回 0/1/2；surface 列出可被检测器观察到的指纹项，便于 diff；keybox 显示当前密钥箱来源与级别。',
        'status: daemons and injector. doctor: full check, exit 0/1/2. surface: observable fingerprint items, for diffing. keybox: current keybox source and level.'
      ) +
      '</div>' +
      '<label class="switch-row diag-toggle"><div class="switch-main"><div class="row-title">' +
      t('keybox 只看 StrongBox', 'keybox: StrongBox only') +
      '</div><div class="hint">' +
      t('加上 --strongbox，读取 keybox_strongbox.xml 那一份。', 'Passes --strongbox to read keybox_strongbox.xml.') +
      '</div></div><input type="checkbox" id="diag-strongbox"></label>' +
      '</div></div>' +
      '<div class="card"><div class="diag-body">' +
      '<div class="field-head"><span class="field-label">' + t('路由解释', 'Route explanation') + '</span></div>' +
      '<div class="hint">' +
      t('回答「这个包这次调用会不会被 OMK 接管」，和注入器用的是同一份策略代码。', 'Answers whether this call is taken over, using the same policy code as the injector.') +
      '</div>' +
      '<div class="diag-form">' +
      '<input class="input mono" id="diag-pkg" placeholder="' + t('包名 必填', 'package (required)') + '" spellcheck="false">' +
      '<input class="input mono" id="diag-uid" placeholder="uid（可空）" inputmode="numeric">' +
      '<input class="input mono" id="diag-sid" placeholder="SID u:r:xxx:s0（可空）" spellcheck="false">' +
      '<input class="input mono" id="diag-method" placeholder="' + t('方法名（可空）', 'method (optional)') + '" spellcheck="false">' +
      '</div>' +
      '<button class="btn small" type="button" data-diag="route" style="margin-top:10px">' + ui.icon('wrench') + t('解释路由', 'Explain route') + '</button>' +
      '</div></div>' +
      '<div class="card"><div class="diag-body" id="diag-output-host">' +
      '<div class="diag-meta" id="diag-head">' + KP.ui.esc(V.title) + '</div>' +
      outputBlock() +
      '</div></div>' +
      '</section>'
    );
  }

  function refreshOutput(root) {
    var host = root.querySelector('#diag-output-host');
    if (host) host.innerHTML = outputBlock();
    var head = root.querySelector('#diag-head');
    if (head) head.textContent = V.title + (V.exit == null ? '' : ' · exit ' + V.exit);
  }

  async function run(ctx, root, args, title) {
    if (V.busy) return;
    V.busy = true;
    V.error = '';
    V.summary = null;
    V.exit = null;
    V.title = title;
    refreshOutput(root);
    try {
      var result = await KP.bridge.diag(args, 45000);
      V.exit = result.errno;
      var body = String(result.stdout || '').trim();
      if (!body) {
        V.error = (result.stderr || '').trim() || t('命令没有输出（exit ', 'no output (exit ') + result.errno + ')';
      } else {
        V.out = pretty(body);
        V.summary = summaryOf(body);
      }
    } catch (error) {
      V.error = error.message || String(error);
    } finally {
      V.busy = false;
      refreshOutput(root);
    }
  }

  function bind(root, ctx) {
    root.onclick = function (event) {
      var btn = event.target.closest('[data-diag]');
      if (!btn) return;
      var action = btn.getAttribute('data-diag');
      if (action === 'status') run(ctx, root, ['status', '--json'], 'status --json');
      else if (action === 'status-deep') run(ctx, root, ['status', '--deep', '--json'], 'status --deep --json');
      else if (action === 'doctor') run(ctx, root, ['doctor', '--json'], 'doctor --json');
      else if (action === 'surface') run(ctx, root, ['surface', '--json'], 'surface --json');
      else if (action === 'keybox') {
        var strong = root.querySelector('#diag-strongbox');
        var args = ['keybox'];
        if (strong && strong.checked) args.push('--strongbox');
        args.push('--json');
        run(ctx, root, args, args.join(' '));
      } else if (action === 'route') {
        var pkg = (root.querySelector('#diag-pkg').value || '').trim();
        if (!pkg) {
          ctx.ui.toast(t('先填包名', 'Enter a package first'), 'error');
          return;
        }
        var args2 = ['route', pkg];
        var uid = (root.querySelector('#diag-uid').value || '').trim();
        var sid = (root.querySelector('#diag-sid').value || '').trim();
        var method = (root.querySelector('#diag-method').value || '').trim();
        if (uid) args2.push('--uid', uid);
        if (sid) args2.push('--sid', sid);
        if (method) args2.push('--method', method);
        args2.push('--json');
        run(ctx, root, args2, 'route ' + pkg + ' --json');
      }
    };
  }

  KP.views.diag = {
    render: function () {
      return renderPage();
    },
    mount: function (root, ctx) {
      bind(root, ctx);
      refreshOutput(root);
    }
  };
})(window);
