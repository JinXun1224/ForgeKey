/* Small UI toolkit: icons, toasts, dialogs, bottom sheets, formatting. */
(function (root) {
  'use strict';
  var KP = (root.KP = root.KP || {});

  var ICONS = {
    grid: '<rect x="3.5" y="3.5" width="6.5" height="6.5" rx="1.5"/><rect x="14" y="3.5" width="6.5" height="6.5" rx="1.5"/><rect x="3.5" y="14" width="6.5" height="6.5" rx="1.5"/><rect x="14" y="14" width="6.5" height="6.5" rx="1.5"/>',
    list: '<path d="M9 6.5h11M9 12h11M9 17.5h11"/><circle cx="4.5" cy="6.5" r="1"/><circle cx="4.5" cy="12" r="1"/><circle cx="4.5" cy="17.5" r="1"/>',
    sliders: '<path d="M4 7h8M18 7h2M4 17h4M14 17h6"/><circle cx="15" cy="7" r="2.2"/><circle cx="11" cy="17" r="2.2"/>',
    key: '<circle cx="7.5" cy="15.5" r="3.5"/><path d="M10.2 12.8L20 3M16.5 3H20v3.5"/>',
    wrench: '<path d="M14.5 5.5a4.2 4.2 0 0 0-5.6 5.6L4 16l4 4 4.9-4.9a4.2 4.2 0 0 0 5.6-5.6l-2.6 2.6-2.9-2.9 2.5-2.7z"/>',
    shield: '<path d="M12 3l7 2.7v5.1c0 4.4-2.9 7.7-7 9.2-4.1-1.5-7-4.8-7-9.2V5.7z"/><path d="M9.3 11.8l1.9 1.9 3.6-3.7"/>',
    alert: '<path d="M12 3.5l9 16H3z"/><path d="M12 9.5v4.8M12 17.2h.01"/>',
    check: '<path d="M4.5 12.5l4.8 4.8L19.8 6.6"/>',
    x: '<path d="M6 6l12 12M18 6L6 18"/>',
    refresh: '<path d="M20.5 12a8.5 8.5 0 1 1-2.5-6"/><path d="M20.5 3.5V9H15"/>',
    search: '<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4 4"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    trash: '<path d="M4 7h16M9.5 7V4h5v3M6 7l1 13h10l1-13"/>',
    download: '<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>',
    upload: '<path d="M12 20V9M7 14l5-5 5 5M5 4h14"/>',
    clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5v5l3 1.8"/>',
    lock: '<rect x="4.5" y="10" width="15" height="10" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>',
    eye: '<path d="M2.5 12S6 6.2 12 6.2 21.5 12 21.5 12 18 17.8 12 17.8 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.6"/>',
    info: '<circle cx="12" cy="12" r="8.7"/><path d="M12 11v5.5M12 7.6h.01"/>',
    restart: '<path d="M4 12a8 8 0 1 0 2.4-5.7"/><path d="M4 4.5V9h4.5"/>',
    chevron: '<path d="M9 6l6 6-6 6"/>',
    copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5h10"/>',
    file: '<path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4"/>',
    back: '<path d="M15 6l-6 6 6 6"/>',
    dot: '<circle cx="12" cy="12" r="4" fill="currentColor" stroke="none"/>'
  };

  var ui = {
    esc: function (value) {
      return String(value == null ? '' : value)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
    },

    icon: function (name, cls) {
      var path = ICONS[name] || ICONS.dot;
      return (
        '<svg class="ico ' +
        (cls || '') +
        '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
        path +
        '</svg>'
      );
    },

    fmtBytes: function (bytes) {
      var n = Number(bytes);
      if (!isFinite(n) || n <= 0) return '0 B';
      var units = ['B', 'KB', 'MB', 'GB'];
      var i = 0;
      while (n >= 1024 && i < units.length - 1) {
        n /= 1024;
        i++;
      }
      return (i === 0 ? n : n.toFixed(n >= 100 ? 0 : 1)) + ' ' + units[i];
    },

    fmtDate: function (epochSeconds) {
      if (!epochSeconds) return '-';
      var d = new Date(Number(epochSeconds) * 1000);
      if (isNaN(d.getTime())) return '-';
      var p = function (v) {
        return (v < 10 ? '0' : '') + v;
      };
      return (
        d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes())
      );
    },

    fmtDateOnly: function (date) {
      if (!date || isNaN(date.getTime())) return '-';
      var p = function (v) {
        return (v < 10 ? '0' : '') + v;
      };
      return date.getFullYear() + '-' + p(date.getMonth() + 1) + '-' + p(date.getDate());
    },

    timeAgo: function (epochSeconds) {
      if (!epochSeconds) return '-';
      var diff = Math.floor(Date.now() / 1000 - Number(epochSeconds));
      if (diff < 10) return t('刚刚', 'just now');
      if (diff < 60) return diff + t(' 秒前', 's ago');
      if (diff < 3600) return Math.floor(diff / 60) + t(' 分钟前', 'm ago');
      if (diff < 86400) return Math.floor(diff / 3600) + t(' 小时前', 'h ago');
      return Math.floor(diff / 86400) + t(' 天前', 'd ago');
    },

    toast: function (message, tone) {
      var host = document.getElementById('toast-host');
      if (!host) return;
      var node = document.createElement('div');
      node.className = 'toast toast-' + (tone || 'info');
      node.setAttribute('role', 'status');
      node.textContent = String(message);
      host.appendChild(node);
      requestAnimationFrame(function () {
        node.classList.add('in');
      });
      setTimeout(function () {
        node.classList.remove('in');
        setTimeout(function () {
          node.remove();
        }, 220);
      }, tone === 'error' ? 4200 : 2600);
    },

    overlay: function () {
      var node = document.createElement('div');
      node.className = 'overlay';
      document.body.appendChild(node);
      var closed = false;
      return {
        node: node,
        open: function () {
          requestAnimationFrame(function () {
            node.classList.add('in');
          });
        },
        close: function () {
          if (closed) return;
          closed = true;
          node.classList.remove('in');
          setTimeout(function () {
            node.remove();
          }, 200);
        }
      };
    },

    confirm: function (options) {
      options = options || {};
      return new Promise(function (resolve) {
        var overlay = ui.overlay();
        var title = options.title || t('确认操作', 'Confirm');
        var body = options.message || '';
        var confirmLabel = options.confirmLabel || t('确定', 'Confirm');
        var cancelLabel = options.cancelLabel || t('取消', 'Cancel');
        var danger = options.danger ? ' danger' : '';
        overlay.node.innerHTML =
          '<div class="dialog" role="dialog" aria-modal="true">' +
          '<div class="dialog-title">' +
          ui.esc(title) +
          '</div>' +
          '<div class="dialog-body">' +
          (body ? ui.esc(body) : '') +
          (options.html || '') +
          '</div>' +
          '<div class="dialog-actions">' +
          '<button class="btn ghost" data-act="cancel">' +
          ui.esc(cancelLabel) +
          '</button>' +
          '<button class="btn primary' +
          danger +
          '" data-act="ok">' +
          ui.esc(confirmLabel) +
          '</button>' +
          '</div></div>';
        function done(value) {
          overlay.close();
          resolve(value);
        }
        overlay.node.querySelector('[data-act="cancel"]').addEventListener('click', function () {
          done(false);
        });
        overlay.node.querySelector('[data-act="ok"]').addEventListener('click', function () {
          done(true);
        });
        overlay.node.addEventListener('click', function (event) {
          if (event.target === overlay.node) done(false);
        });
        overlay.open();
        setTimeout(function () {
          var ok = overlay.node.querySelector('[data-act="ok"]');
          if (ok) ok.focus();
        }, 60);
      });
    },

    input: function (options) {
      options = options || {};
      return new Promise(function (resolve) {
        var overlay = ui.overlay();
        var value = options.value || '';
        overlay.node.innerHTML =
          '<div class="dialog" role="dialog" aria-modal="true">' +
          '<div class="dialog-title">' +
          ui.esc(options.title || t('输入', 'Input')) +
          '</div>' +
          '<div class="dialog-body">' +
          '<label class="input-label">' +
          ui.esc(options.label || '') +
          '<input class="input" type="text" inputmode="' +
          (options.numeric ? 'numeric' : 'text') +
          '" autocomplete="off" spellcheck="false" value="' +
          ui.esc(value) +
          '" placeholder="' +
          ui.esc(options.placeholder || '') +
          '">' +
          '</label>' +
          '<div class="field-error" hidden></div>' +
          (options.hint ? '<div class="hint">' + ui.esc(options.hint) + '</div>' : '') +
          '</div>' +
          '<div class="dialog-actions">' +
          '<button class="btn ghost" data-act="cancel">' +
          ui.esc(t('取消', 'Cancel')) +
          '</button>' +
          '<button class="btn primary" data-act="ok">' +
          ui.esc(options.confirmLabel || t('确定', 'OK')) +
          '</button>' +
          '</div></div>';
        var input = overlay.node.querySelector('input');
        var error = overlay.node.querySelector('.field-error');
        function finish(result) {
          overlay.close();
          resolve(result);
        }
        function submit() {
          var next = input.value.trim();
          var message = options.validate ? options.validate(next) : '';
          if (message) {
            error.textContent = message;
            error.hidden = false;
            input.focus();
            return;
          }
          finish(next);
        }
        overlay.node.querySelector('[data-act="cancel"]').addEventListener('click', function () {
          finish(null);
        });
        overlay.node.querySelector('[data-act="ok"]').addEventListener('click', submit);
        input.addEventListener('keydown', function (event) {
          if (event.key === 'Enter') submit();
        });
        overlay.node.addEventListener('click', function (event) {
          if (event.target === overlay.node) finish(null);
        });
        overlay.open();
        setTimeout(function () {
          input.focus();
          input.select();
        }, 80);
      });
    },

    sheet: function (options) {
      options = options || {};
      var overlay = ui.overlay();
      overlay.node.innerHTML =
        '<div class="sheet" role="dialog" aria-modal="true">' +
        '<div class="sheet-grab"></div>' +
        '<div class="sheet-head">' +
        '<div class="sheet-title">' +
        ui.esc(options.title || '') +
        '</div>' +
        '<button class="icon-btn" data-act="close" aria-label="close">' +
        ui.icon('x') +
        '</button>' +
        '</div>' +
        '<div class="sheet-body"></div>' +
        '</div>';
      var body = overlay.node.querySelector('.sheet-body');
      if (options.node) body.appendChild(options.node);
      if (options.html) body.innerHTML = options.html;
      function close() {
        overlay.close();
      }
      overlay.node.querySelector('[data-act="close"]').addEventListener('click', close);
      overlay.node.addEventListener('click', function (event) {
        if (event.target === overlay.node) close();
      });
      overlay.open();
      return { node: overlay.node, body: body, close: close };
    },

    chip: function (label, tone) {
      return '<span class="chip ' + (tone || '') + '">' + ui.esc(label) + '</span>';
    },

    empty: function (iconName, title, text) {
      return (
        '<div class="empty">' +
        '<div class="empty-icon">' +
        ui.icon(iconName || 'info') +
        '</div>' +
        '<div class="empty-title">' +
        ui.esc(title) +
        '</div>' +
        (text ? '<div class="empty-text">' + ui.esc(text) + '</div>' : '') +
        '</div>'
      );
    }
  };

  KP.ui = ui;
})(window);