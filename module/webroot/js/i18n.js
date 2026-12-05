/* Bilingual helper: t('中文', 'English'). */
(function (root) {
  'use strict';
  var KP = (root.KP = root.KP || {});
  var STORAGE_KEY = 'kp.lang';

  function detect() {
    try {
      var saved = localStorage.getItem(STORAGE_KEY);
      if (saved === 'zh' || saved === 'en') return saved;
    } catch (e) {}
    var lang = (navigator.language || navigator.userLanguage || 'zh').toLowerCase();
    return lang.indexOf('zh') === 0 ? 'zh' : 'en';
  }

  var api = {
    lang: detect(),
    get: function () {
      return api.lang;
    },
    set: function (lang) {
      if (lang !== 'zh' && lang !== 'en') return;
      api.lang = lang;
      try {
        localStorage.setItem(STORAGE_KEY, lang);
      } catch (e) {}
    },
    t: function (zh, en) {
      return api.lang === 'zh' ? zh : en;
    }
  };

  KP.i18n = api;
  root.t = function (zh, en) {
    return api.lang === 'zh' ? zh : en;
  };
})(window);