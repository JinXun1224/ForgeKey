/* State: loads both OhMyKeymint files, applies edits through the TOML editor. */
(function (root) {
  'use strict';
  var KP = (root.KP = root.KP || {});

  // Resolved lazily: bridge.js is loaded after this file in some test setups.
  function bridge() {
    return KP.bridge;
  }
  function tomlApi() {
    return KP.toml;
  }

  var INTERCEPT_KEYS = [
    'get_security_level',
    'get_key_entry',
    'update_subcomponent',
    'list_entries',
    'delete_key',
    'grant',
    'ungrant',
    'get_number_of_entries',
    'list_entries_batched',
    'get_supplementary_attestation_info'
  ];

  var LOG_LEVELS = ['off', 'error', 'warn', 'info', 'debug', 'trace'];

  var PATCH_FIELDS = ['security_patch', 'os_patchlevel', 'vendor_patchlevel', 'boot_patchlevel'];

  function defaults() {
    return {
      status: {},
      loaded: false,
      loadError: null,
      injectorBase: '',
      configBase: '',
      injector: {
        version: 1,
        scoop: [],
        main: { enabled: true, log_level: 'debug' },
        filter: {
          enabled: true,
          deny_packages: [],
          block_android_package: true,
          allow_unknown_package: false,
          system_app_contexts: []
        },
        intercept: {}
      },
      config: {
        version: 3,
        main: {
          log_level: 'debug',
          force_skip_system_biometric_hat_verification: false,
          retire_stale_keybox_bound_keys: true,
          ta_operation_delay_ms: [9, 21],
          ta_generation_delay_ms: [6, 16],
          ta_control_delay_ms: [1, 4],
          mask_strongbox_feature: false
        },
        app_patch_levels: [],
        trust: {
          os_version: 'auto',
          security_patch: 'auto',
          os_patchlevel: 'auto',
          vendor_patchlevel: 'auto',
          boot_patchlevel: 'auto',
          verified_boot_state: true,
          device_locked: true
        },
        device: {
          brand: '',
          device: '',
          product: '',
          manufacturer: '',
          model: '',
          serial: '',
          overrideTelephonyProperties: false,
          meid: '',
          imei: '',
          imei2: ''
        }
      },
      files: { injector: false, config: false, keybox: false },
      dirty: { injector: false, config: false },
      rev: 0,
      extras: { configRaw: {}, injectorRaw: {} }
    };
  }

  var store = defaults();
  var listeners = [];

  function emit() {
    listeners.forEach(function (fn) {
      try {
        fn(store);
      } catch (e) {
        console.error(e);
      }
    });
  }

  function parseInjector(text) {
    var doc = tomlApi().scan(text);
    var target = store.injector;
    target.version = tomlApi().get(doc, '', 'version');
    var scoop = tomlApi().get(doc, '', 'scoop');
    target.scoop = Array.isArray(scoop) ? scoop.slice() : [];
    target.main.enabled = tomlApi().get(doc, 'main', 'enabled') !== false;
    target.main.log_level = tomlApi().get(doc, 'main', 'log_level') || 'debug';
    target.filter.enabled = tomlApi().get(doc, 'filter', 'enabled') !== false;
    var deny = tomlApi().get(doc, 'filter', 'deny_packages');
    target.filter.deny_packages = Array.isArray(deny) ? deny.slice() : [];
    target.filter.block_android_package = tomlApi().get(doc, 'filter', 'block_android_package') !== false;
    target.filter.allow_unknown_package = tomlApi().get(doc, 'filter', 'allow_unknown_package') === true;
    target.intercept = {};
    INTERCEPT_KEYS.forEach(function (key) {
      var value = tomlApi().get(doc, 'intercept', key);
      target.intercept[key] = value !== false;
    });
    target.filter.system_app_contexts = KP.omkext.readInlineMap(store.injectorBase, 'filter', 'system_app_contexts');
    store.extras = store.extras || {};
    store.extras.injectorExtra = INTERCEPT_KEYS.filter(function (key) {
      return !tomlApi().has(doc, 'intercept', key);
    });
  }

  function parseConfig(text) {
    var doc = tomlApi().scan(text);
    var target = store.config;
    target.version = tomlApi().get(doc, '', 'version');
    target.main.log_level = tomlApi().get(doc, 'main', 'log_level') || 'debug';
    target.main.force_skip_system_biometric_hat_verification =
      tomlApi().get(doc, 'main', 'force_skip_system_biometric_hat_verification') === true;
    target.main.retire_stale_keybox_bound_keys =
      tomlApi().get(doc, 'main', 'retire_stale_keybox_bound_keys') !== false;

    var trust = target.trust;
    trust.os_version = tomlApi().get(doc, 'trust', 'os_version');
    if (trust.os_version === undefined) trust.os_version = 'auto';
    PATCH_FIELDS.forEach(function (key) {
      var value = tomlApi().get(doc, 'trust', key);
      trust[key] = value === undefined ? 'auto' : value;
    });
    trust.vb_key = tomlApi().get(doc, 'trust', 'vb_key');
    if (trust.vb_key === undefined) trust.vb_key = 'auto';
    trust.vb_hash = tomlApi().get(doc, 'trust', 'vb_hash');
    if (trust.vb_hash === undefined) trust.vb_hash = 'auto';
    trust.verified_boot_state = tomlApi().get(doc, 'trust', 'verified_boot_state') !== false;
    trust.device_locked = tomlApi().get(doc, 'trust', 'device_locked') !== false;

    var device = target.device;
    ['brand', 'device', 'product', 'manufacturer', 'model', 'serial', 'meid', 'imei', 'imei2'].forEach(function (key) {
      var value = tomlApi().get(doc, 'device', key);
      device[key] = value === undefined ? '' : String(value);
    });
    device.overrideTelephonyProperties = tomlApi().get(doc, 'device', 'overrideTelephonyProperties') === true;

    // Secrets are never edited by the panel, but their presence matters.
    store.cryptoPresent = tomlApi().has(doc, 'crypto', 'root_kek_seed') && tomlApi().has(doc, 'crypto', 'kak_seed');
    store.authTokenKeyPresent = tomlApi().has(doc, 'crypto', 'auth_token_hmac_key');

    var ext = KP.omkext;
    target.main.ta_operation_delay_ms = ext.readNumberPair(store.configBase, 'main', 'ta_operation_delay_ms') || [9, 21];
    target.main.ta_generation_delay_ms = ext.readNumberPair(store.configBase, 'main', 'ta_generation_delay_ms') || [6, 16];
    target.main.ta_control_delay_ms = ext.readNumberPair(store.configBase, 'main', 'ta_control_delay_ms') || [1, 4];
    target.main.mask_strongbox_feature = tomlApi().get(doc, 'main', 'mask_strongbox_feature') === true;
    target.app_patch_levels = ext.readAppProfiles(store.configBase);
  }

  function applyInjector() {
    var text = store.injectorBase;
    var model = store.injector;
    text = tomlApi().set(text, '', 'version', 1);
    text = tomlApi().set(text, '', 'scoop', model.scoop);
    text = tomlApi().set(text, 'main', 'enabled', !!model.main.enabled);
    text = tomlApi().set(text, 'main', 'log_level', model.main.log_level);
    text = tomlApi().set(text, 'filter', 'enabled', !!model.filter.enabled);
    text = tomlApi().set(text, 'filter', 'deny_packages', model.filter.deny_packages);
    text = tomlApi().set(text, 'filter', 'block_android_package', !!model.filter.block_android_package);
    text = tomlApi().set(text, 'filter', 'allow_unknown_package', !!model.filter.allow_unknown_package);
    INTERCEPT_KEYS.forEach(function (key) {
      text = tomlApi().set(text, 'intercept', key, !!model.intercept[key]);
    });
    text = KP.omkext.writeInlineMap(text, 'filter', 'system_app_contexts', model.filter.system_app_contexts || []);
    return text;
  }

  function applyConfig() {
    var text = store.configBase;
    var model = store.config;
    // version stays at the value OMK wrote; never bump it from the panel.
    text = tomlApi().set(text, 'main', 'log_level', model.main.log_level);
    text = tomlApi().set(
      text,
      'main',
      'force_skip_system_biometric_hat_verification',
      !!model.main.force_skip_system_biometric_hat_verification
    );
    text = tomlApi().set(text, 'main', 'retire_stale_keybox_bound_keys', !!model.main.retire_stale_keybox_bound_keys);

    var osVersion = String(model.trust.os_version == null ? 'auto' : model.trust.os_version).trim();
    text = tomlApi().set(text, 'trust', 'os_version', /^\d+$/.test(osVersion) ? Number(osVersion) : osVersion || 'auto');
    PATCH_FIELDS.forEach(function (key) {
      text = tomlApi().set(text, 'trust', key, normalizePatch(model.trust[key]));
    });
    ['vb_key', 'vb_hash'].forEach(function (key) {
      text = tomlApi().set(text, 'trust', key, normalizePatch(model.trust[key]));
    });
    text = tomlApi().set(text, 'trust', 'verified_boot_state', !!model.trust.verified_boot_state);
    text = tomlApi().set(text, 'trust', 'device_locked', !!model.trust.device_locked);

    var device = model.device;
    ['brand', 'device', 'product', 'manufacturer', 'model', 'serial', 'meid', 'imei', 'imei2'].forEach(function (key) {
      text = tomlApi().set(text, 'device', key, String(device[key] == null ? '' : device[key]));
    });
    text = tomlApi().set(text, 'device', 'overrideTelephonyProperties', !!device.overrideTelephonyProperties);

    var main = model.main;
    ['ta_operation_delay_ms', 'ta_generation_delay_ms', 'ta_control_delay_ms'].forEach(function (key) {
      var pair = main[key] || [0, 0];
      text = KP.omkext.writeNumberPair(text, 'main', key, pair);
    });
    text = tomlApi().set(text, 'main', 'mask_strongbox_feature', !!main.mask_strongbox_feature);
    text = KP.omkext.writeAppProfiles(text, model.app_patch_levels || []);
    return text;
  }

  function normalizePatch(value) {
    var text = String(value == null ? 'auto' : value).trim();
    return text === '' ? 'auto' : text;
  }

  function packageValid(name) {
    return /^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z0-9_]+)+$/.test(String(name || '').trim());
  }

  function normalizePackages(list) {
    var seen = Object.create(null);
    var out = [];
    (list || []).forEach(function (item) {
      var name = String(item || '').trim();
      if (!name || seen[name]) return;
      seen[name] = true;
      out.push(name);
    });
    return out;
  }

  function readFresh(name) {
    return bridge()
      .read(name)
      .then(function (text) {
        return tomlApi().normalize(text);
      })
      .catch(function () {
        return null;
      });
  }

  // Returns [{section,key,value}] for keys whose raw value differs between the
  // loaded base document and the edited document.
  // Values edited through omkext.js keep their own textual shape (inline table,
  // numeric pair, [app_patch_levels."pkg"] block). Rebase must not rewrite them
  // as quoted strings, so they are skipped and re-applied verbatim afterwards.
  var EXT_KEYS = {
    'filter.system_app_contexts': true,
    'main.ta_operation_delay_ms': true,
    'main.ta_generation_delay_ms': true,
    'main.ta_control_delay_ms': true
  };

  function isExtKey(id) {
    return !!EXT_KEYS[id] || id.indexOf('app_patch_levels.') === 0;
  }

  function applyExtConfig(text, model) {
    var ext = KP.omkext;
    ['ta_operation_delay_ms', 'ta_generation_delay_ms', 'ta_control_delay_ms'].forEach(function (key) {
      text = ext.writeNumberPair(text, 'main', key, model.main[key] || [0, 0]);
    });
    text = tomlApi().set(text, 'main', 'mask_strongbox_feature', !!model.main.mask_strongbox_feature);
    return ext.writeAppProfiles(text, model.app_patch_levels || []);
  }

  function changeSet(baseText, nextText) {
    var before = tomlApi().scan(baseText);
    var after = tomlApi().scan(nextText);
    var changes = [];
    after.order.forEach(function (id) {
      var afterRaw = after.entries[id].rawValue.replace(/\s+/g, ' ').trim();
      var beforeRaw = before.entries[id] ? before.entries[id].rawValue.replace(/\s+/g, ' ').trim() : null;
      if (afterRaw === beforeRaw) return;
      if (isExtKey(id)) return;
      var dot = id.lastIndexOf('.');
      var section = dot >= 0 ? id.slice(0, dot) : '';
      var key = dot >= 0 ? id.slice(dot + 1) : id;
      changes.push({ section: section, key: key, value: tomlApi().get(after, section, key) });
    });
    return changes;
  }

  // Applies this panel's pending edits to the current on-disk document, so an
  // IMEI that OMK discovered in the background or a manual edit in another
  // editor is not overwritten by a stale in-memory copy.
  function rebase(fresh, baseText, nextText) {
    var text = fresh;
    changeSet(baseText, nextText).forEach(function (change) {
      if (Array.isArray(change.value)) {
        // Arrays are lists edited by the user. Merge the add/remove intent onto
        // the fresh list instead of replacing it, so entries added by another
        // editor survive.
        var baseValue = tomlApi().get(baseText, change.section, change.key) || [];
        var currentValue = tomlApi().get(text, change.section, change.key) || [];
        var merged = currentValue.filter(function (item) {
          return !(baseValue.indexOf(item) >= 0 && change.value.indexOf(item) < 0);
        });
        change.value.forEach(function (item) {
          if (baseValue.indexOf(item) < 0 && merged.indexOf(item) < 0) merged.push(item);
        });
        text = tomlApi().set(text, change.section, change.key, merged);
      } else {
        text = tomlApi().set(text, change.section, change.key, change.value);
      }
    });
    return text;
  }

  var api = {
    INTERCEPT_KEYS: INTERCEPT_KEYS,
    LOG_LEVELS: LOG_LEVELS,
    PATCH_FIELDS: PATCH_FIELDS,
    packageValid: packageValid,
    normalizePackages: normalizePackages,
    normalizePatch: normalizePatch,

    get: function () {
      return store;
    },

    reset: function () {
      store = defaults();
    },

    subscribe: function (fn) {
      listeners.push(fn);
      return function () {
        listeners = listeners.filter(function (item) {
          return item !== fn;
        });
      };
    },

    notify: emit,

    loadStatus: async function () {
      var status = await bridge().status();
      store.status = status;
      return status;
    },

    load: async function () {
      store.loadError = null;
      if (!store.status || store.status.helper !== '1') await api.loadStatus();
      var status = store.status;
      var hasInjector = status.injector_exists === '1';
      var hasConfig = status.config_exists === '1';
      store.files.injector = hasInjector;
      store.files.config = hasConfig;
      store.files.keybox = status.keybox_exists === '1';

      if (hasInjector) {
        store.injectorBase = tomlApi().normalize(await bridge().read('injector'));
        parseInjector(store.injectorBase);
      }
      if (hasConfig) {
        store.configBase = tomlApi().normalize(await bridge().read('config'));
        parseConfig(store.configBase);
      }
      store.dirty.injector = false;
      store.dirty.config = false;
      store.loaded = true;
      emit();
      return store;
    },

    touch: function (which) {
      store.dirty[which] = true;
      emit();
    },

    bump: function () {
      store.rev++;
      return store.rev;
    },

    rebuildInjector: applyInjector,
    rebuildConfig: applyConfig,

    saveInjector: async function () {
      if (!store.files.injector) throw new Error(t('injector.toml 不存在', 'injector.toml does not exist'));
      var revAtStart = store.rev;
      store.injector.scoop = normalizePackages(store.injector.scoop);
      store.injector.filter.deny_packages = normalizePackages(store.injector.filter.deny_packages);
      var next = applyInjector();
      var fresh = await readFresh('injector');
      var text = next;
      if (fresh !== null && fresh !== store.injectorBase) {
        text = rebase(fresh, store.injectorBase, next);
      }
      text = KP.omkext.writeInlineMap(text, 'filter', 'system_app_contexts', store.injector.filter.system_app_contexts || []);
      var problems = tomlApi().validate(text);
      if (problems.length) {
        throw new Error(t('配置校验失败：', 'validation failed: ') + problems[0].message);
      }
      var result = await bridge().write('injector', text);
      store.injectorBase = text;
      // A field edit made while this save was in flight owns the newer model;
      // re-parsing now would silently discard it.
      if (store.rev === revAtStart) parseInjector(text);
      store.dirty.injector = false;
      emit();
      return result;
    },

    saveConfig: async function () {
      if (!store.files.config) throw new Error(t('config.toml 不存在', 'config.toml does not exist'));
      var revAtStart = store.rev;
      var next = applyConfig();
      var fresh = await readFresh('config');
      var text = next;
      if (fresh !== null && fresh !== store.configBase) {
        text = rebase(fresh, store.configBase, next);
      }
      text = applyExtConfig(text, store.config);
      var problems = tomlApi().validate(text);
      if (problems.length) {
        throw new Error(t('配置校验失败：', 'validation failed: ') + problems[0].message);
      }
      var result = await bridge().write('config', text);
      store.configBase = text;
      if (store.rev === revAtStart) parseConfig(text);
      store.dirty.config = false;
      emit();
      return result;
    },

    // Applies changed [trust]/[device] fields to the live file and reports the
    // restart requirement declared in the OMK configuration guide.
    restartRequirement: function () {
      if (!store.files.config) return null;
      var next = applyConfig();
      var before = tomlApi().scan(store.configBase);
      var after = tomlApi().scan(next);
      var changed = [];
      Object.keys(after.entries).forEach(function (id) {
        var a = after.entries[id].rawValue.replace(/\s+/g, ' ').trim();
        var b = before.entries[id] ? before.entries[id].rawValue.replace(/\s+/g, ' ').trim() : null;
        if (a !== b) changed.push(id);
      });
      var needKeymint = false;
      var needReboot = false;
      var hotTrust = PATCH_FIELDS.map(function (k) {
        return 'trust.' + k;
      });
      changed.forEach(function (id) {
        if (id === 'main.force_skip_system_biometric_hat_verification') return;
        if (id === 'main.retire_stale_keybox_bound_keys') return;
        if (hotTrust.indexOf(id) >= 0) return;
        needKeymint = true;
      });
      var vbChanged = changed.some(function (id) {
        return id === 'trust.vb_key' || id === 'trust.vb_hash';
      });
      if (vbChanged) {
        var wasRandom =
          /^"?random"?$/i.test(tomlApi().getRaw(store.configBase, 'trust', 'vb_key') || '') ||
          /^"?random"?$/i.test(tomlApi().getRaw(store.configBase, 'trust', 'vb_hash') || '');
        if (wasRandom && changed.length <= 2) needReboot = true;
      }
      var hotPatchesOnly =
        changed.length > 0 &&
        changed.every(function (id) {
          return hotTrust.indexOf(id) >= 0;
        });
      return {
        changed: changed,
        needKeymintRestart: needKeymint,
        needReboot: needReboot,
        hotPatchOnly: hotPatchesOnly
      };
    },

    statusSummary: function () {
      var s = store.status;
      return {
        omkInstalled: s.omk_installed === '1',
        omkDisabled: s.omk_disabled === '1',
        omkVersion: s.omk_version || '',
        keymintAlive: s.keymint_alive === '1',
        injected: s.injected === '1',
        keystorePid: s.keystore_pid || '0',
        restartPending: s.restart_pending === '1',
        dataExists: s.omk_data_exists === '1'
      };
    }
  };

  KP.store = api;
})(window);
