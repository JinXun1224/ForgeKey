/* Keybox page: inspect, replace and restore keybox.xml files. */
(function (root) {
  'use strict';
  var KP = (root.KP = root.KP || {});
  KP.views = KP.views || {};

  function statusPill(exists) {
    return (
      '<span class="pill ' +
      (exists ? 'pill-ok' : 'pill-warn') +
      '"><span class="pill-dot"></span>' +
      (exists ? t('已加载', 'loaded') : t('不存在', 'missing')) +
      '</span>'
    );
  }

  function fmtShortHash(hash) {
    if (!hash) return '-';
    return hash.slice(0, 12) + '…' + hash.slice(-8);
  }

  function expiryTone(date) {
    if (!date) return '';
    var now = Date.now();
    if (date.getTime() < now) return 'bad';
    if (date.getTime() - now < 90 * 86400000) return 'warn';
    return 'ok';
  }

  function certRow(cert, index, total) {
    var ui = KP.ui;
    var role = index === 0 ? t('叶子证书', 'leaf') : index === total - 1 ? t('根证书', 'root') : t('中间证书', 'intermediate');
    var tone = expiryTone(cert.notAfter);
    var expired = cert.notAfter && cert.notAfter.getTime() < Date.now();
    return (
      '<div class="cert">' +
      '<div class="cert-head"><span class="cert-role">' +
      ui.esc(role) +
      '</span><span class="cert-cn">' +
      ui.esc(KP.x509.displayName(cert.subject) || '-') +
      '</span>' +
      (expired ? '<span class="badge bad">' + t('已过期', 'expired') + '</span>' : tone === 'warn' ? '<span class="badge warn">' + t('即将过期', 'expiring') + '</span>' : '') +
      '</div>' +
      '<div class="cert-grid">' +
      '<div><span class="muted">' +
      t('颁发者', 'Issuer') +
      '</span><br>' +
      ui.esc(KP.x509.displayName(cert.issuer) || '-') +
      '</div>' +
      '<div><span class="muted">' +
      t('有效期', 'Validity') +
      '</span><br>' +
      ui.esc(ui.fmtDateOnly(cert.notBefore) + ' → ' + ui.fmtDateOnly(cert.notAfter)) +
      '</div>' +
      '<div><span class="muted">' +
      t('序列号', 'Serial') +
      '</span><br><code>' +
      ui.esc(cert.serial) +
      '</code></div>' +
      '<div><span class="muted">' +
      t('算法', 'Algorithm') +
      '</span><br>' +
      ui.esc(KP.x509.algorithmName(cert.signatureAlgorithm)) +
      '</div>' +
      '</div>' +
      '<div class="cert-fp"><span class="muted">SHA-256</span> <code title="' +
      ui.esc(cert.fingerprint) +
      '">' +
      ui.esc(cert.fingerprint.slice(0, 32) + '…') +
      '</code></div>' +
      '</div>'
    );
  }

  function chainBlock(key, parsed) {
    var ui = KP.ui;
    var label = key.algorithm === 'ecdsa' ? 'ECDSA' : key.algorithm === 'rsa' ? 'RSA' : key.algorithm;
    return (
      '<div class="chain">' +
      '<div class="chain-head"><span class="chain-alg">' +
      ui.esc(label) +
      '</span><span class="muted">' +
      key.certs.length +
      ' ' +
      t('张证书', 'certificates') +
      (key.privateKeys ? ' · ' + t('含私钥', 'private key present') : '') +
      '</span></div>' +
      (key.certs.length
        ? key.certs
            .map(function (cert, index) {
              return certRow(cert, index, key.certs.length);
            })
            .join('')
        : '<div class="notice notice-warn">' + ui.esc(t('该算法没有可用证书', 'No usable certificate for this algorithm')) + '</div>') +
      (key.errors && key.errors.length
        ? '<div class="notice notice-warn">' + ui.esc(key.errors.join('; ')) + '</div>'
        : '') +
      '</div>'
    );
  }

  function shapeLabel(shape) {
    if (shape === 'rkp') return t('RKP 链', 'RKP chain');
    if (shape === 'tee') return t('TEE 链', 'TEE chain');
    if (shape === 'strongbox') return t('StrongBox 链', 'StrongBox chain');
    if (shape === 'software') return t('软件链', 'Software chain');
    return t('未知', 'Unknown');
  }

  function healthCard(health, expected) {
    if (!health) return '';
    var ui = KP.ui;
    var issues = health.issues.slice();
    if (expected && expected !== 'auto' && health.chainShape !== expected) {
      issues.push({
        tone: 'bad',
        text: t('期望链形态为 ', 'Expected chain shape is ') + shapeLabel(expected) + t('，实际为 ', ', actual ') + shapeLabel(health.chainShape)
      });
    }
    var tone = issues.some(function (issue) { return issue.tone === 'bad'; }) ? 'bad' : issues.length ? 'warn' : 'ok';
    var expiry = health.expired
      ? t('已过期', 'expired')
      : health.daysRemaining === null
        ? t('有效期未知', 'expiry unknown')
        : t('剩余 ', '') + health.daysRemaining + t(' 天', ' days');
    return (
      '<div class="health-card health-' + tone + '" style="--health-score:' + health.score + '">' +
      '<div class="health-score"><span>' + health.score + '</span><small>' + t('分', 'score') + '</small></div>' +
      '<div class="health-main">' +
      '<div class="health-title">' + ui.icon('shield') + '<span>' + t('密钥箱健康', 'Keybox health') + '</span>' +
      '<span class="badge ' + tone + '">' + shapeLabel(health.chainShape) + '</span></div>' +
      '<div class="health-sub">' +
      (health.attestation ? t('含 attestation 扩展', 'attestation extension present') : t('缺 attestation 扩展', 'attestation extension missing')) +
      ' · ' + health.totalCerts + t(' 张证书', ' certificates') + ' · ' + expiry +
      '</div>' +
      '</div>' +
      (issues.length
        ? '<div class="health-issues">' + issues.map(function (issue) {
            return '<div class="health-issue ' + issue.tone + '">' + ui.esc(issue.text) + '</div>';
          }).join('') + '</div>'
        : '<div class="health-issues"><div class="health-issue ok">' + t('未发现明显问题', 'No obvious issue found') + '</div></div>') +
      '</div>'
    );
  }

  function historyCard(ctx, which) {
    var ui = KP.ui;
    var data = ctx.state.keyboxes || {};
    var history = data.history && data.history[which];
    var entries = history && history.entries ? history.entries.slice().reverse() : [];
    var title = which === 'tee' ? t('TEE 轮换历史', 'TEE rotation history') : t('StrongBox 轮换历史', 'StrongBox rotation history');
    return (
      '<section class="card history-card">' +
      '<div class="card-title-row"><div class="card-title">' + ui.icon('clock') + '<span>' + title + '</span></div>' +
      '<span class="badge">' + entries.length + '</span></div>' +
      (entries.length
        ? '<div class="history-list">' + entries.map(function (entry) {
            return '<div class="history-row">' +
              '<div class="history-time">' + ui.esc(ui.fmtDate(entry.timestamp)) + '</div>' +
              '<div class="history-main"><code>' + ui.esc(fmtShortHash(entry.oldSha)) + '</code> → <code>' + ui.esc(fmtShortHash(entry.newSha)) + '</code></div>' +
              '<div class="history-meta">' + entry.oldCerts + ' → ' + entry.newCerts + t(' 张证书', ' certs') + '</div>' +
              '</div>';
          }).join('') + '</div>'
        : '<div class="hint">' + t('还没有轮换记录。更换密钥箱时会自动备份并写入历史。', 'No rotation history yet. Replacing a keybox archives the old one and records it here.') + '</div>') +
      '</section>'
    );
  }

  function policyCard(ctx) {
    var ui = KP.ui;
    var current = (ctx.state.keyboxes && ctx.state.keyboxes.expectedChain) || 'auto';
    var options = [
      ['auto', t('自动', 'Auto')],
      ['tee', t('TEE', 'TEE')],
      ['rkp', t('RKP', 'RKP')],
      ['software', t('软件链', 'Software')],
      ['strongbox', t('StrongBox', 'StrongBox')]
    ];
    return (
      '<section class="card policy-card">' +
      '<div class="card-title-row"><div class="card-title">' + ui.icon('sliders') + '<span>' + t('链形态策略', 'Chain shape policy') + '</span></div></div>' +
      '<div class="inline-form"><select class="input" data-policy>' +
      options.map(function (item) {
        return '<option value="' + item[0] + '"' + (current === item[0] ? ' selected' : '') + '>' + item[1] + '</option>';
      }).join('') +
      '</select><span class="muted">' + t('健康检查会对照此期望值', 'Health checks compare against this expectation') + '</span></div>' +
      '</section>'
    );
  }

  var ONLINE_SOURCES = {
    yurikey: {
      label: 'Yurikey',
      hint: t('RKP 链 · 来自 Yurii0307/yurikey', 'RKP chain · from Yurii0307/yurikey'),
      url: 'https://raw.githubusercontent.com/Yurii0307/yurikey/main/key'
    },
    integrity: {
      label: 'Integrity-Box',
      hint: t('TEE/RKP 链 · 来自 MeowDump/Integrity-Box', 'TEE/RKP chain · from MeowDump/Integrity-Box'),
      url: 'https://github.com/MeowDump/Integrity-Box/releases/download/archive/Megatron'
    }
  };

  function onlineCard() {
    var ui = KP.ui;
    return (
      '<section class="card online-card">' +
      '<div class="card-title-row"><div class="card-title">' + ui.icon('download') + '<span>' + t('在线获取密钥箱', 'Online keybox') + '</span></div></div>' +
      '<div class="online-grid">' +
      Object.keys(ONLINE_SOURCES).map(function (key) {
        var item = ONLINE_SOURCES[key];
        return '<button class="online-source" type="button" data-act="online" data-source="' + key + '">' +
          '<span class="online-source-title">' + ui.esc(item.label) + '</span>' +
          '<span class="online-source-hint">' + ui.esc(item.hint) + '</span>' +
          '<span class="online-source-icon">' + ui.icon('download') + '</span>' +
          '</button>';
      }).join('') +
      '</div>' +
      '<div class="hint">' + t('下载后会先归档当前 TEE 密钥箱，再按链形态策略检查并写入；临时文件不会保留。', 'The current TEE keybox is archived first, then the downloaded chain is checked against the policy and installed. Temporary files are removed.') + '</div>' +
      '</section>'
    );
  }

  var AUTO_INTERVALS = [
    [12, t('12 小时', '12 hours')],
    [24, t('24 小时', '24 hours')],
    [48, t('48 小时', '48 hours')],
    [72, t('3 天', '3 days')],
    [120, t('5 天', '5 days')],
    [168, t('7 天', '7 days')]
  ];

  function autoCard(ctx) {
    var ui = KP.ui;
    var auto = (ctx.state.keyboxes && ctx.state.keyboxes.auto) || {};
    var enabled = String(auto.enabled) === '1';
    var interval = Number(auto.interval_hours) || 24;
    var source = auto.source || 'yurikey';
    var status = auto.last_result || 'never';
    var next = enabled && Number(auto.next_run) ? t('下次 ', 'Next ') + ui.fmtDate(auto.next_run) : t('开启后按间隔自动检查', 'Checks automatically after it is enabled');
    return (
      '<section class="card auto-card">' +
      '<div class="card-title-row"><div class="card-title">' + ui.icon('clock') + '<span>' + t('定时自动获取', 'Scheduled refresh') + '</span></div>' +
      '<span class="badge ' + (status === 'fail' ? 'bad' : status === 'ok' ? 'ok' : '') + '">' + ui.esc(status === 'ok' ? t('正常', 'ok') : status === 'fail' ? t('失败', 'failed') : t('未运行', 'idle')) + '</span></div>' +
      '<div class="switch-row"><div class="switch-main"><div class="row-title">' + t('自动更新密钥箱', 'Automatic keybox refresh') + '</div>' +
      '<div class="hint">' + ui.esc(next) + '</div></div>' +
      '<button class="switch" type="button" role="switch" aria-checked="' + (enabled ? 'true' : 'false') + '" data-act="auto-toggle"><span class="knob"></span></button></div>' +
      '<div class="auto-grid">' +
      '<label class="auto-field"><span class="hint">' + t('间隔', 'Interval') + '</span><select class="input" data-auto-interval>' +
      AUTO_INTERVALS.map(function (item) {
        return '<option value="' + item[0] + '"' + (interval === item[0] ? ' selected' : '') + '>' + ui.esc(item[1]) + '</option>';
      }).join('') + '</select></label>' +
      '<label class="auto-field"><span class="hint">' + t('来源', 'Source') + '</span><select class="input" data-auto-source>' +
      Object.keys(ONLINE_SOURCES).map(function (key) {
        return '<option value="' + key + '"' + (source === key ? ' selected' : '') + '>' + ui.esc(ONLINE_SOURCES[key].label) + '</option>';
      }).join('') + '</select></label>' +
      '</div>' +
      '<div class="hint">' + t('到期后由后台服务下载、解码并轮换；失败会保留当前密钥箱并稍后重试。', 'When due, the background service downloads, decodes and rotates the keybox. Failures keep the current keybox and retry later.') + '</div>' +
      '</section>'
    );
  }

  function b64ToBytes(text) {
    var bin = root.atob(String(text || '').replace(/\s+/g, ''));
    var bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
  }

  function bytesToText(bytes) {
    if (root.TextDecoder) return new root.TextDecoder('utf-8').decode(bytes);
    var escaped = '';
    for (var i = 0; i < bytes.length; i++) escaped += '%' + ('0' + bytes[i].toString(16)).slice(-2);
    return decodeURIComponent(escaped);
  }

  function rot13(text) {
    return String(text).replace(/[A-Za-z]/g, function (ch) {
      var code = ch.charCodeAt(0);
      if (code >= 65 && code <= 90) return String.fromCharCode((code - 65 + 13) % 26 + 65);
      return String.fromCharCode((code - 97 + 13) % 26 + 97);
    });
  }

  function decodeOnline(source, raw) {
    if (source === 'yurikey') return bytesToText(b64ToBytes(raw));
    var text = String(raw || '').replace(/\s+/g, '');
    for (var i = 0; i < 10; i++) text = root.atob(text.replace(/\s+/g, ''));
    if (text.length % 2) throw new Error(t('在线文件长度无效', 'The online file has an invalid length'));
    var bytes = new Uint8Array(text.length / 2);
    for (var j = 0; j < bytes.length; j++) {
      var byte = parseInt(text.slice(j * 2, j * 2 + 2), 16);
      if (!isFinite(byte)) throw new Error(t('在线文件编码无效', 'The online file is not valid hex'));
      bytes[j] = byte;
    }
    return rot13(bytesToText(bytes));
  }

  async function fetchOnline(ctx, source) {
    var item = ONLINE_SOURCES[source];
    if (!item) return;
    var ok = await KP.ui.confirm({
      title: t('从 ' + item.label + ' 获取密钥箱？', 'Fetch the keybox from ' + item.label + '?'),
      message: t(
        '当前 TEE 密钥箱会先归档到面板备份；下载内容会按链形态策略检查，失败时保留现有密钥箱。',
        'The current TEE keybox is archived first. The download is checked against the chain policy; on failure the current keybox is kept.'
      ),
      confirmLabel: t('获取并轮换', 'Fetch and rotate'),
      danger: true
    });
    if (!ok) return;
    await ctx.withBusy(t('正在获取 ' + item.label + '…', 'Fetching ' + item.label + '…'), async function () {
      var meta = null;
      var raw = '';
      try {
        try {
          meta = await ctx.api.keyboxDownload(source);
          raw = await ctx.api.readAny(meta.path);
        } catch (helperError) {
          var response = await root.fetch(item.url, { cache: 'no-store' });
          if (!response.ok) throw new Error(t('下载失败：HTTP ', 'Download failed: HTTP ') + response.status);
          raw = await response.text();
        }
        var xml = decodeOnline(source, raw);
        if (xml.indexOf('<AndroidAttestation') < 0 && xml.indexOf('<Keybox') < 0) {
          throw new Error(t('下载内容不是 AndroidAttestation 或 Keybox XML', 'The download is not AndroidAttestation or Keybox XML'));
        }
        var parsed = KP.keybox.parse(xml);
        if (!parsed || !parsed.keys.length) {
          throw new Error(t('下载内容没有可用的 ECDSA 证书链', 'The download contains no usable ECDSA chain'));
        }
        await ctx.api.rotateKeyboxContent('tee', xml);
        KP.ui.toast(t('已从 ' + item.label + ' 更新密钥箱', 'Keybox updated from ' + item.label), 'success');
        await refresh(ctx);
      } catch (error) {
        KP.ui.toast((error && error.message) || String(error), 'error');
      } finally {
        if (meta && meta.path) {
          try {
            await ctx.api.keyboxOnlineClean(meta.path);
          } catch (cleanupError) {}
        }
      }
    });
  }

  function keyboxCard(ctx, which) {
    var ui = KP.ui;
    var data = ctx.state.keyboxes || {};
    var meta = which === 'tee' ? data.tee : data.strongbox;
    var content = which === 'tee' ? data.contents && data.contents.tee : data.contents && data.contents.strongbox;
    var title = which === 'tee' ? t('TEE 密钥箱', 'TEE keybox') : t('StrongBox 密钥箱', 'StrongBox keybox');
    var path = meta && meta.path ? meta.path : which === 'tee' ? '/data/misc/keystore/omk/keybox.xml' : '/data/misc/keystore/omk/keybox_strongbox.xml';
    var exists = meta && meta.exists === '1';
    var parsed = content ? KP.keybox.parse(content) : null;
    var health = content ? KP.keybox.healthReport(content) : null;

    var body = '';

    if (!exists) {
      body +=
        '<div class="notice notice-info">' +
        ui.icon('info') +
        '<div>' +
        (which === 'tee'
          ? t('keybox.xml 不存在。ForgeKey 会在启动时重新生成。', 'keybox.xml does not exist. ForgeKey regenerates it at start.')
          : t('没有独立 StrongBox 密钥箱，StrongBox 跟随 TEE 身份。', 'No dedicated StrongBox keybox; StrongBox follows the TEE identity.')) +
        '</div></div>';
    } else {
      body +=
        '<div class="keybox-meta">' +
        '<div class="kv-row"><span class="kv-key">' + t('路径', 'Path') + '</span><span class="kv-value"><code>' + ui.esc(path) + '</code></span></div>' +
        '<div class="kv-row"><span class="kv-key">' + t('大小', 'Size') + '</span><span class="kv-value">' + ui.esc(ui.fmtBytes(meta.bytes)) + '</span></div>' +
        '<div class="kv-row"><span class="kv-key">' + t('修改时间', 'Modified') + '</span><span class="kv-value">' + ui.esc(ui.timeAgo(meta.mtime)) + '</span></div>' +
        '<div class="kv-row"><span class="kv-key">' + t('文件 SHA-256', 'File SHA-256') + '</span><span class="kv-value"><code title="' + ui.esc(meta.sha256) + '">' + ui.esc(fmtShortHash(meta.sha256)) + '</code></span></div>' +
        '<div class="kv-row"><span class="kv-key">' + t('设备标识', 'Device IDs') + '</span><span class="kv-value">' + ui.esc((meta.device_ids || '').split(',').filter(Boolean).join(', ') || '-') + '</span></div>' +
        '</div>';

      body += healthCard(health, data.expectedChain);

      if (parsed) {
        if (parsed.errors.length) {
          body +=
            '<div class="notice notice-warn">' +
            ui.icon('alert') +
            '<div>' +
            ui.esc(
              t('解析提示：', 'Parse notes: ') +
                parsed.errors
                  .map(function (e) {
                    return e.message;
                  })
                  .join('; ')
            ) +
            '</div></div>';
        }
        body += parsed.keys
          .map(function (key) {
            return chainBlock(key, parsed);
          })
          .join('');
      }
    }

    var actions =
      '<div class="row-actions wrap">' +
      '<button class="btn small primary" data-act="replace" data-which="' +
      which +
      '">' +
      ui.icon('upload') +
      t('轮换', 'Rotate') +
      '</button>' +
      (which === 'tee'
        ? '<button class="btn small ghost" data-act="aosp">' +
          ui.icon('refresh') +
          t('恢复 AOSP 默认', 'Restore AOSP') +
          '</button>'
        : exists
          ? '<button class="btn small danger" data-act="remove-strongbox">' +
            ui.icon('trash') +
            t('移除', 'Remove') +
            '</button>'
          : '') +
      '</div>';

    return (
      '<section class="card keybox-card">' +
      '<div class="card-title-row"><div class="card-title">' +
      ui.icon('key') +
      '<span>' +
      title +
      '</span></div>' +
      statusPill(exists) +
      '</div>' +
      body +
      actions +
      '</section>' +
      historyCard(ctx, which)
    );
  }

  function intro() {
    return (
      '<div class="note">' +
      KP.ui.icon('lock') +
      '<div>' +
      t(
        '密钥箱包含私钥，请勿公开分享。更换密钥箱会改变 attestation 身份；若开启了 retire_stale_keybox_bound_keys，旧密钥会在下次重载时被删除。',
        'A keybox contains private keys; never share it. Replacing it changes the attestation identity; with retire_stale_keybox_bound_keys enabled, old keys are deleted on the next reload.'
      ) +
      '</div></div>'
    );
  }

  KP.views.keybox = {
    render: function (ctx) {
      var ui = KP.ui;
      if (!ctx.store.get().files.config) {
        return '<section class="page">' + ui.empty('key', t('OMK 尚未初始化', 'OMK is not initialized'), t('先安装并启动 ForgeKey。', 'Install and start ForgeKey first.')) + '</section>';
      }
      if (!ctx.state.keyboxes) {
        return '<section class="page">' + ui.empty('key', t('正在读取密钥箱…', 'Reading keybox…')) + '</section>';
      }
      return (
        '<section class="page">' +
        '<div class="page-head"><div><h2>' +
        t('密钥箱', 'Keybox') +
        '</h2><p class="muted">' +
        t('查看证书链、替换 TEE / StrongBox 密钥箱。', 'Inspect certificate chains and replace the TEE / StrongBox keybox.') +
        '</p></div></div>' +
        intro() +
        policyCard(ctx) +
        onlineCard() +
        autoCard(ctx) +
        keyboxCard(ctx, 'tee') +
        keyboxCard(ctx, 'strongbox') +
        '<div class="footnote">' +
        t('更换后建议重启 KeyMint，使新身份立即生效。', 'Restart KeyMint after a replacement so the new identity takes effect.') +
        '</div>' +
        '</section>'
      );
    },

    mount: function (root, ctx) {
      root.onclick = function (event) {
        var act = event.target.closest('[data-act]');
        if (!act) return;
        var action = act.getAttribute('data-act');
        var which = act.getAttribute('data-which');
        if (action === 'replace') openReplace(ctx, which);
        else if (action === 'aosp') restoreAosp(ctx);
        else if (action === 'remove-strongbox') removeStrongbox(ctx);
        else if (action === 'online') fetchOnline(ctx, act.getAttribute('data-source'));
        else if (action === 'auto-toggle') toggleAuto(ctx);
      };

      root.onchange = async function (event) {
        var autoSel = event.target.closest('[data-auto-interval],[data-auto-source]');
        if (autoSel) {
          var key = autoSel.hasAttribute('data-auto-interval') ? 'interval_hours' : 'source';
          try {
            await ctx.api.keyboxAuto('set', key + '=' + autoSel.value);
            KP.ui.toast(t('自动获取设置已更新', 'Scheduled refresh updated'), 'success');
            await refresh(ctx);
          } catch (error) {
            KP.ui.toast(error.message, 'error');
          }
          return;
        }
        var select = event.target.closest('[data-policy]');
        if (!select) return;
        try {
          await ctx.api.keyboxPolicy('set', select.value);
          KP.ui.toast(t('链形态策略已更新', 'Chain shape policy updated'), 'success');
          await refresh(ctx);
        } catch (error) {
          KP.ui.toast(error.message, 'error');
        }
      };
    }
  };

  async function toggleAuto(ctx) {
    var auto = (ctx.state.keyboxes && ctx.state.keyboxes.auto) || {};
    var enable = String(auto.enabled) === '1' ? 0 : 1;
    try {
      await ctx.api.keyboxAuto('set', 'enabled=' + enable);
      KP.ui.toast(
        enable ? t('已开启定时自动获取', 'Scheduled refresh enabled') : t('已关闭定时自动获取', 'Scheduled refresh disabled'),
        'success'
      );
      await refresh(ctx);
    } catch (error) {
      KP.ui.toast(error.message, 'error');
    }
  }

  function refresh(ctx) {
    ctx.invalidateKeyboxes();
    return ctx.loadKeyboxes(true).then(function () {
      ctx.store.loadStatus().then(function () {
        ctx.renderView();
      });
    });
  }

  async function restoreAosp(ctx) {
    var ok = await KP.ui.confirm({
      title: t('恢复 AOSP 软件密钥箱', 'Restore the AOSP software keybox'),
      message: t(
        '将把 ForgeKey 模块自带的 AOSP 软件 attestation 密钥箱复制回 keybox.xml。现有证书链会被替换，旧密钥可能失效。',
        'Copy the AOSP software attestation keybox bundled with ForgeKey back to keybox.xml. The current chain is replaced and old keys may become unusable.'
      ),
      confirmLabel: t('恢复', 'Restore'),
      danger: true
    });
    if (!ok) return;
    await ctx.withBusy(t('正在恢复…', 'Restoring…'), async function () {
      try {
        await ctx.api.restoreAospKeybox();
        KP.ui.toast(t('已恢复 AOSP 密钥箱', 'AOSP keybox restored'), 'success');
        await refresh(ctx);
        ctx.banner(
          t('已恢复 AOSP 密钥箱。重启 KeyMint 后生效。', 'AOSP keybox restored. Restart KeyMint to apply.'),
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

  async function removeStrongbox(ctx) {
    var ok = await KP.ui.confirm({
      title: t('移除 StrongBox 密钥箱', 'Remove the StrongBox keybox'),
      message: t('删除 keybox_strongbox.xml 后，StrongBox 将跟随 TEE 身份。', 'After deleting keybox_strongbox.xml, StrongBox follows the TEE identity.'),
      confirmLabel: t('移除', 'Remove'),
      danger: true
    });
    if (!ok) return;
    await ctx.withBusy(t('正在移除…', 'Removing…'), async function () {
      try {
        await ctx.api.removeStrongbox();
        KP.ui.toast(t('已移除', 'Removed'), 'success');
        await refresh(ctx);
      } catch (error) {
        KP.ui.toast(error.message, 'error');
      }
    });
  }

  function openReplace(ctx, which) {
    var ui = KP.ui;
    var body = document.createElement('div');
    body.className = 'replace-sheet';
    body.innerHTML =
      '<div class="note">' +
      ui.icon('alert') +
      '<div>' +
      t('文件必须是完整的 AndroidAttestation XML，且至少包含一条 ECDSA 证书链。面板不会修改其中的密钥。', 'The file must be a complete AndroidAttestation XML with at least one ECDSA chain. The panel never edits the keys.') +
      '</div></div>' +
      '<div class="section-head"><h3>' +
      t('下载目录中的密钥箱', 'Keybox files in Download') +
      '</h3></div>' +
      '<div id="kb-files" class="list compact"><div class="loading small-loading"><div class="spinner small"></div>' +
      t('正在查找…', 'Searching…') +
      '</div></div>' +
      '<div class="section-head"><h3>' +
      t('输入文件路径', 'File path') +
      '</h3></div>' +
      '<div class="inline-form"><input class="input" id="kb-path" placeholder="/sdcard/Download/keybox.xml"><button class="btn" id="kb-path-go">' +
      t('导入', 'Import') +
      '</button></div>' +
      '<div class="section-head"><h3>' +
      t('粘贴 XML 内容', 'Paste XML') +
      '</h3></div>' +
      '<textarea class="input textarea" id="kb-paste" rows="6" spellcheck="false" placeholder="&lt;?xml version=&quot;1.0&quot;?&gt; …"></textarea>' +
      '<div class="field-error" id="kb-paste-error" hidden></div>' +
      '<div class="row-actions"><button class="btn primary" id="kb-paste-go">' +
      t('检查并导入', 'Validate and import') +
      '</button></div>';

    var sheet = ui.sheet({
      title: t('更换 / 轮换', 'Replace / rotate') + (which === 'tee' ? t(' TEE 密钥箱', ' TEE keybox') : t(' StrongBox 密钥箱', ' StrongBox keybox')),
      node: body
    });

    var filesBox = body.querySelector('#kb-files');
    ctx.api
      .findKeybox()
      .then(function (files) {
        if (!files.length) {
          filesBox.innerHTML = '<div class="hint">' + t('常见位置没有找到 keybox.xml，可手动输入路径。', 'No keybox.xml in the usual places; enter a path manually.') + '</div>';
          return;
        }
        filesBox.innerHTML = files
          .map(function (file) {
            return (
              '<button class="list-row" data-file="' +
              ui.esc(file.path) +
              '"><span class="row-icon">' +
              ui.icon('file') +
              '</span><span class="row-main"><span class="row-title">' +
              ui.esc(file.path) +
              '</span><span class="row-sub">' +
              ui.esc(ui.fmtBytes(file.bytes) + ' · ' + ui.timeAgo(file.mtime)) +
              '</span></span><span class="chev">' +
              ui.icon('chevron') +
              '</span></button>'
            );
          })
          .join('');
        filesBox.querySelectorAll('[data-file]').forEach(function (button) {
          button.addEventListener('click', function () {
            var path = button.getAttribute('data-file');
            sheet.close();
            importPath(ctx, which, path);
          });
        });
      })
      .catch(function () {
        filesBox.innerHTML = '<div class="hint">' + t('查找失败，可手动输入路径。', 'Search failed; enter a path manually.') + '</div>';
      });

    body.querySelector('#kb-path-go').addEventListener('click', function () {
      var path = body.querySelector('#kb-path').value.trim();
      if (!path) return;
      sheet.close();
      importPath(ctx, which, path);
    });

    body.querySelector('#kb-paste-go').addEventListener('click', function () {
      var text = body.querySelector('#kb-paste').value.trim();
      var errorBox = body.querySelector('#kb-paste-error');
      if (!text) {
        errorBox.textContent = t('请先粘贴 XML', 'Paste the XML first');
        errorBox.hidden = false;
        return;
      }
      var check = KP.keybox.validate(text);
      if (!check.ok) {
        errorBox.textContent = check.errors
          .map(function (e) {
            return e.message;
          })
          .join('; ');
        errorBox.hidden = false;
        return;
      }
      errorBox.hidden = true;
      sheet.close();
      importContent(ctx, which, text);
    });
  }

  async function confirmReplace(ctx, which, detail) {
    return KP.ui.confirm({
      title: t('确认更换密钥箱？', 'Replace the keybox?'),
      message:
        (which === 'tee' ? t('将替换 TEE 密钥箱。', 'The TEE keybox will be replaced.') : t('将替换 StrongBox 密钥箱。', 'The StrongBox keybox will be replaced.')) +
        ' ' +
        detail +
        ' ' +
        t('现有密钥可能因此失效；旧文件会自动归档，并记入轮换历史。', 'Existing keys may become unusable; the old file is archived and recorded in rotation history.'),
      confirmLabel: t('轮换', 'Rotate'),
      danger: true
    });
  }

  async function importPath(ctx, which, path) {
    var ok = await confirmReplace(ctx, which, t('来源：', 'Source: ') + path);
    if (!ok) return;
    await ctx.withBusy(t('正在导入…', 'Importing…'), async function () {
      try {
        await ctx.api.rotateKeybox(which, path);
        KP.ui.toast(t('密钥箱已轮换', 'Keybox rotated'), 'success');
        await afterImport(ctx);
      } catch (error) {
        KP.ui.toast(error.message, 'error');
      }
    });
  }

  async function importContent(ctx, which, text) {
    var ok = await confirmReplace(ctx, which, '');
    if (!ok) return;
    await ctx.withBusy(t('正在导入…', 'Importing…'), async function () {
      try {
        await ctx.api.rotateKeyboxContent(which, text);
        KP.ui.toast(t('密钥箱已轮换', 'Keybox rotated'), 'success');
        await afterImport(ctx);
      } catch (error) {
        KP.ui.toast(error.message, 'error');
      }
    });
  }

  async function afterImport(ctx) {
    await refresh(ctx);
    ctx.banner(
      t('密钥箱已轮换，旧文件已归档。重启 KeyMint 后新身份生效。', 'Keybox rotated and the old file archived. Restart KeyMint for the new identity to take effect.'),
      'warn',
      t('重启 KeyMint', 'Restart KeyMint'),
      function () {
        ctx.restart('keymint');
      }
    );
  }
})(window);