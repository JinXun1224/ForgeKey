/* KernelSU / APatch WebUI bridge and Keymint Panel helper client. */
(function (root) {
  'use strict';
  var KP = (root.KP = root.KP || {});
  var callbackCounter = 0;
  var MODULE_ID = 'oh_my_keymint';
  var STATE_DIR = '/data/adb/keymint_panel';
  var TMP_DIR = STATE_DIR + '/tmp';
  var helperPromise = null;

  function getKsu() {
    return typeof root.ksu !== 'undefined' ? root.ksu : null;
  }

  function quote(value) {
    return "'" + String(value).replace(/'/g, "'\\''") + "'";
  }

  function randomId() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }

  // Splits text into here-document chunks without adding or losing bytes.
  // Each returned body is appended with a trailing newline by the shell.
  function chunkText(text, maxBytes) {
    var limit = maxBytes || 6000;
    var source = String(text == null ? '' : text);
    var lines = source.split('\n');
    if (lines.length && lines[lines.length - 1] === '') lines.pop();
    var chunks = [];
    var current = [];
    var size = 0;

    lines.forEach(function (line) {
      if (size > 0 && size + line.length + 1 > limit) {
        chunks.push(current);
        current = [];
        size = 0;
      }
      current.push(line);
      size += line.length + 1;
    });
    if (current.length) chunks.push(current);

    return chunks.map(function (chunk) {
      var marker = 'KP_EOF_' + randomId().replace(/[^A-Za-z0-9]/g, '');
      // The terminator is only recognised as a whole line; avoid accidental
      // collisions with (extremely unlikely) user content.
      while (
        chunk.some(function (line) {
          return line === marker;
        })
      ) {
        marker += '_';
      }
      return { marker: marker, body: chunk.join('\n') };
    });
  }

  function execRaw(command, timeoutMs) {
    var ksu = getKsu();
    return new Promise(function (resolve, reject) {
      if (!ksu) {
        reject(new Error(t('没有可用的 KernelSU WebUI 桥接', 'KernelSU WebUI bridge is not available')));
        return;
      }
      var name = 'kp_cb_' + Date.now() + '_' + callbackCounter++;
      var settled = false;
      var timer = setTimeout(function () {
        if (settled) return;
        settled = true;
        delete root[name];
        resolve({ errno: -2, stdout: '', stderr: t('命令超时', 'command timed out') });
      }, timeoutMs || 30000);

      root[name] = function (errno, stdout, stderr) {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        delete root[name];
        resolve({ errno: Number(errno) || 0, stdout: stdout || '', stderr: stderr || '' });
      };

      try {
        ksu.exec(command, JSON.stringify({}), name);
      } catch (error) {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        delete root[name];
        reject(error);
      }
    });
  }

  function kv(text) {
    var out = {};
    String(text || '')
      .split('\n')
      .forEach(function (line) {
        var idx = line.indexOf('=');
        if (idx <= 0) return;
        out[line.slice(0, idx).trim()] = line.slice(idx + 1);
      });
    return out;
  }

  function fail(result, what) {
    var message = (result.stderr || '').trim() || 'exit ' + result.errno;
    var error = new Error(what + ': ' + message);
    error.result = result;
    return error;
  }

  async function resolveHelper() {
    if (helperPromise) return helperPromise;
    helperPromise = (async function () {
      var candidates = [
        '/data/adb/modules/' + MODULE_ID + '/common/omkctl',
        '/data/adb/modules/.' + MODULE_ID + '/common/omkctl',
        STATE_DIR + '/omkctl'
      ];
      for (var i = 0; i < candidates.length; i++) {
        var result = await execRaw('[ -f ' + quote(candidates[i]) + ' ] && echo 1', 8000);
        if (result.errno === 0 && result.stdout.trim() === '1') return candidates[i];
      }
      throw new Error(
        t(
          '找不到模块助手脚本，请重新安装 Keymint Panel',
          'Module helper script was not found. Reinstall Keymint Panel.'
        )
      );
    })();
    try {
      return await helperPromise;
    } catch (error) {
      helperPromise = null;
      throw error;
    }
  }

  async function run(args, timeoutMs) {
    var helper = await resolveHelper();
    var command = 'sh ' + quote(helper);
    for (var i = 0; i < args.length; i++) command += ' ' + quote(args[i]);
    return execRaw(command, timeoutMs);
  }

  async function helper(args, timeoutMs) {
    var result = await run(args, timeoutMs);
    if (result.errno !== 0) throw fail(result, String(args[0]));
    return result.stdout;
  }

  async function helperKv(args, timeoutMs) {
    return kv(await helper(args, timeoutMs));
  }

  async function stagePayload(name, content) {
    var tmp = TMP_DIR + '/' + name + '.' + randomId();
    var chunks = chunkText(content, 3000);
    var setup = await execRaw(
      'umask 077; mkdir -p ' + quote(TMP_DIR) + '; chmod 700 ' + quote(STATE_DIR) + ' ' + quote(TMP_DIR) + '; : > ' + quote(tmp),
      8000
    );
    if (setup.errno !== 0) throw fail(setup, t('创建临时文件失败', 'failed to create temp file'));

    try {
      for (var i = 0; i < chunks.length; i++) {
        var command =
          'cat >> ' + quote(tmp) + " <<'" + chunks[i].marker + "'\n" + chunks[i].body + '\n' + chunks[i].marker;
        var append = await execRaw(command, 15000);
        if (append.errno !== 0) {
          throw fail(append, t('写入临时文件失败', 'failed to write temp file'));
        }
      }
      var finish = await execRaw('chmod 600 ' + quote(tmp), 8000);
      if (finish.errno !== 0) throw fail(finish, t('设置临时文件权限失败', 'failed to set temp file mode'));
      return tmp;
    } catch (error) {
      execRaw('rm -f ' + quote(tmp), 5000);
      throw error;
    }
  }

  async function diag(args, timeoutMs) {
    return run(['diag'].concat(args), timeoutMs || 30000);
  }

  var api = {
    MODULE_ID: MODULE_ID,
    STATE_DIR: STATE_DIR,
    available: function () {
      if (root.KP_TEST) return true;
      return !!getKsu();
    },

    exec: execRaw,
    diag: diag,
    kv: kv,
    quote: quote,
    _chunkText: chunkText,

    toast: function (message) {
      var ksu = getKsu();
      if (ksu && typeof ksu.toast === 'function') {
        try {
          ksu.toast(String(message));
          return;
        } catch (e) {}
      }
      if (KP.ui && KP.ui.toast) KP.ui.toast(message);
    },

    exit: function () {
      var ksu = getKsu();
      try {
        if (ksu && typeof ksu.exit === 'function') ksu.exit();
      } catch (e) {}
    },

    edgeToEdge: function () {
      var ksu = getKsu();
      try {
        if (ksu && typeof ksu.enableEdgeToEdge === 'function') ksu.enableEdgeToEdge(true);
        else if (ksu && typeof ksu.enableInsets === 'function') ksu.enableInsets(true);
      } catch (e) {}
    },

    status: function () {
      return helperKv(['status'], 20000);
    },

    read: async function (name) {
      return helper(['read', name], 15000);
    },

    readAny: async function (path) {
      return helper(['read-any', path], 20000);
    },

    write: async function (name, content) {
      var tmp = await stagePayload(name, content);
      try {
        return await helperKv(['write', name, tmp], 30000);
      } finally {
        execRaw('rm -f ' + quote(tmp), 5000);
      }
    },

    restart: function (which) {
      return helperKv(['restart', which], 15000);
    },

    startDaemons: function () {
      return helperKv(['start-daemons'], 30000);
    },

    permissions: function () {
      return helperKv(['permissions'], 20000);
    },

    integrateStatus: function () {
      return helperKv(['integrate', 'status'], 15000);
    },

    integrate: function (mode) {
      return helperKv(['integrate', mode], 20000);
    },

    selfUninstall: function () {
      return helperKv(['self-uninstall'], 25000);
    },

    log: async function (name, lines) {
      return helper(['log', name, String(lines || 200)], 20000);
    },

    exportLog: function (name) {
      return helperKv(['export-log', name], 20000);
    },

    keyboxStatus: function (which) {
      return helperKv(['keybox-status', which || 'tee'], 15000);
    },

    importKeybox: function (which, path) {
      return helperKv(['keybox-import', which, path], 30000);
    },

    importKeyboxContent: async function (which, content) {
      var tmp = await stagePayload('keybox-' + which, content);
      try {
        return await helperKv(['keybox-import', which, tmp], 30000);
      } finally {
        execRaw('rm -f ' + quote(tmp), 5000);
      }
    },

    restoreAospKeybox: function () {
      return helperKv(['keybox-aosp'], 30000);
    },

    strongbox: async function (action) {
      return helperKv(['strongbox', action || 'status'], 15000);
    },

    removeStrongbox: function () {
      return helperKv(['keybox-remove-strongbox'], 15000);
    },

    findKeybox: async function () {
      var text = await helper(['find-keybox'], 15000);
      var files = [];
      var current = null;
      text.split('\n').forEach(function (line) {
        if (line.indexOf('path=') === 0) {
          current = { path: line.slice(5) };
          files.push(current);
        } else if (current && line.indexOf('bytes=') === 0) {
          current.bytes = Number(line.slice(6));
        } else if (current && line.indexOf('mtime=') === 0) {
          current.mtime = Number(line.slice(6));
        }
      });
      return files;
    },

    keyboxHistory: async function (which) {
      var text = await helper(['keybox-history', which || 'tee', '20'], 15000);
      var out = { count: 0, entries: [] };
      text.split('\n').forEach(function (line) {
        if (line.indexOf('count=') === 0) out.count = Number(line.slice(6));
        else if (line.indexOf('entry=') === 0) {
          var parts = line.slice(6).split('|');
          out.entries.push({
            timestamp: Number(parts[0]) || 0,
            target: parts[1] || '',
            oldSha: parts[2] || '',
            newSha: parts[3] || '',
            oldCerts: Number(parts[4]) || 0,
            newCerts: Number(parts[5]) || 0,
            action: parts[6] || ''
          });
        }
      });
      return out;
    },

    rotateKeybox: function (which, path) {
      return helperKv(['keybox-rotate', which || 'tee', path], 30000);
    },

    rotateKeyboxContent: async function (which, content) {
      var tmp = await stagePayload('keybox-rotate-' + which, content);
      try {
        return await helperKv(['keybox-rotate', which || 'tee', tmp], 30000);
      } finally {
        execRaw('rm -f ' + quote(tmp), 5000);
      }
    },

    keyboxDownload: function (source) {
      return helperKv(['keybox-download', source || 'yurikey'], 60000);
    },

    keyboxOnlineClean: function (path) {
      return helper(['keybox-online-clean', path], 5000);
    },

    keyboxPolicy: async function (action, value) {
      if (action === 'set') return helperKv(['keybox-policy', 'set', value], 15000);
      return helperKv(['keybox-policy', 'get'], 15000);
    },

    keyboxAuto: async function (action, value) {
      if (action === 'set') return helperKv(['keybox-auto', 'set', value], 15000);
      return helperKv(['keybox-auto', 'get'], 15000);
    },

    backupCreate: function (label) {
      return helperKv(['backup-create', label || 'manual'], 40000);
    },

    backupList: async function () {
      var text = await helper(['backup-list'], 20000);
      var items = [];
      var current = null;
      text.split('\n').forEach(function (line) {
        if (line.indexOf('name=') === 0) {
          current = { name: line.slice(5) };
          items.push(current);
        } else if (current && line.indexOf('bytes=') === 0) {
          current.bytes = Number(line.slice(6));
        } else if (current && line.indexOf('mtime=') === 0) {
          current.mtime = Number(line.slice(6));
        }
      });
      return items;
    },

    backupRestore: function (name) {
      return helperKv(['backup-restore', name], 60000);
    },

    backupDelete: function (name) {
      return helperKv(['backup-delete', name], 15000);
    },

    listPackages: async function (kind) {
      var ksu = getKsu();
      if (ksu) {
        try {
          var pmFn = ksu.pm;
          var pm = typeof pmFn === 'function' ? pmFn() : pmFn;
          if (pm && typeof pm.listPackages === 'function') {
            var parsed = JSON.parse(pm.listPackages(kind === 'system' ? 'system' : 'user'));
            if (Array.isArray(parsed)) return Array.from(new Set(parsed));
          }
        } catch (e) {}
        try {
          if (typeof ksu.listPackages === 'function') {
            var list = JSON.parse(ksu.listPackages(kind === 'system' ? 'system' : 'user'));
            if (Array.isArray(list)) return Array.from(new Set(list));
          }
        } catch (e) {}
      }
      var flag = kind === 'system' ? '-s' : '-3';
      var result = await execRaw('pm list packages ' + flag + ' 2>/dev/null | sed "s/^package://"', 30000);
      if (result.errno !== 0 && !result.stdout) throw fail(result, 'pm list packages');
      return Array.from(
        new Set(
          result.stdout
            .split('\n')
            .map(function (line) {
              return line.trim();
            })
            .filter(Boolean)
        )
      );
    },

    packagesInfo: async function (packages) {
      if (!packages.length) return [];
      var ksu = getKsu();
      if (ksu) {
        try {
          var pmFn = ksu.pm;
          var pm = typeof pmFn === 'function' ? pmFn() : pmFn;
          if (pm && typeof pm.getPackagesInfo === 'function') {
            var parsed = JSON.parse(pm.getPackagesInfo(JSON.stringify(packages)));
            if (Array.isArray(parsed)) return parsed;
          }
        } catch (e) {}
        try {
          if (typeof ksu.getPackagesInfo === 'function') {
            var legacy = JSON.parse(ksu.getPackagesInfo(JSON.stringify(packages)));
            if (Array.isArray(legacy)) return legacy;
          }
        } catch (e) {}
      }
      return packages.map(function (pkg) {
        return { packageName: pkg, appLabel: pkg };
      });
    }
  };

  if (root.KP_TEST && typeof root.KP_TEST === 'object') {
    Object.keys(root.KP_TEST).forEach(function (key) {
      api[key] = root.KP_TEST[key];
    });
  }

  KP.bridge = api;
})(window);