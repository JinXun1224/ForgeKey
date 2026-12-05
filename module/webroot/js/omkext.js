/* Helpers for the config areas the line editor cannot express: inline tables,
 * numeric pairs and `[app_patch_levels."pkg@user"]` blocks. Everything here is
 * plain text in / plain text out so the rest of the panel keeps its
 * comment-preserving edit model. */
(function (root) {
  'use strict';
  var KP = (root.KP = root.KP || {});

  var SECTION_RE = /^\s*\[\s*([^\]]+?)\s*\]\s*(?:#.*)?$/;

  function unquote(value) {
    var text = String(value == null ? '' : value).trim();
    if (text.length >= 2 && text.charAt(0) === '"' && text.charAt(text.length - 1) === '"') {
      return text
        .slice(1, -1)
        .replace(/\\"/g, '"')
        .replace(/\\\\/g, '\\')
        .replace(/\\n/g, '\n')
        .replace(/\\t/g, '\t');
    }
    return text;
  }

  function quote(value) {
    return '"' + String(value == null ? '' : value).replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';
  }

  function lines(text) {
    return String(text == null ? '' : text).replace(/\r\n?/g, '\n').split('\n');
  }

  function sectionRange(ls, section) {
    var start = -1;
    var i;
    for (i = 0; i < ls.length; i++) {
      var m = ls[i].match(SECTION_RE);
      if (m && m[1] === section) {
        start = i;
        break;
      }
    }
    if (start < 0) return null;
    var end = ls.length;
    for (i = start + 1; i < ls.length; i++) {
      if (SECTION_RE.test(ls[i])) {
        end = i;
        break;
      }
    }
    return { start: start, end: end };
    }

  function stripComment(text) {
    var out = '';
    var inString = null;
    for (var i = 0; i < text.length; i++) {
      var c = text.charAt(i);
      if (inString) {
        out += c;
        if (c === '\\' && i + 1 < text.length) {
          out += text.charAt(++i);
        } else if (c === inString) {
          inString = null;
        }
        continue;
      }
      if (c === '"' || c === "'") {
        inString = c;
        out += c;
        continue;
      }
      if (c === '#') break;
      out += c;
    }
    return out.trim();
  }

  // ---- inline maps: key = { "a" = "b", "c" = "d" } -----------------------

  function readInlineMap(text, section, key) {
    var ls = lines(text);
    var range = sectionRange(ls, section);
    if (!range) return [];
    var re = new RegExp('^\\s*' + key + '\\s*=\\s*\\{(.*)\\}\\s*(?:#.*)?$');
    for (var i = range.start + 1; i < range.end; i++) {
      var m = ls[i].match(re);
      if (!m) continue;
      var pairs = [];
      var pairRe = /"((?:[^"\\]|\\.)*)"\s*=\s*"((?:[^"\\]|\\.)*)"/g;
      var p;
      while ((p = pairRe.exec(m[1])) !== null) {
        pairs.push({ name: unquote('"' + p[1] + '"'), value: unquote('"' + p[2] + '"') });
      }
      return pairs;
    }
    return [];
  }

  function renderInlineMap(pairs) {
    if (!pairs || !pairs.length) return '{}';
    return (
      '{ ' +
      pairs
        .map(function (pair) {
          return quote(pair.name) + ' = ' + quote(pair.value);
        })
        .join(', ') +
      ' }'
    );
  }

  function writeInlineMap(text, section, key, pairs) {
    var ls = lines(text);
    var range = sectionRange(ls, section);
    var rendered = key + ' = ' + renderInlineMap(pairs);
    var re = new RegExp('^(\\s*)' + key + '\\s*=\\s*\\{(.*)\\}\\s*(#.*)?$');
    var i;
    if (range) {
      for (i = range.start + 1; i < range.end; i++) {
        var m = ls[i].match(re);
        if (m) {
          ls[i] = m[1] + rendered + (m[3] ? ' ' + m[3] : '');
          return ls.join('\n');
        }
      }
      // Insert before the first blank/next header at the end of the section.
      var at = range.end;
      while (at - 1 > range.start && /^\s*$/.test(ls[at - 1])) at--;
      ls.splice(at, 0, rendered);
      return ls.join('\n');
    }
    while (ls.length && /^\s*$/.test(ls[ls.length - 1])) ls.pop();
    ls.push('', '[' + section + ']', rendered, '');
    return ls.join('\n');
  }

  // ---- numeric pairs: key = [min, max] -----------------------------------

  function readNumberPair(text, section, key) {
    var ls = lines(text);
    var range = sectionRange(ls, section);
    if (!range) return null;
    var re = new RegExp('^\\s*' + key + '\\s*=\\s*\\[\\s*(\\d+)\\s*,\\s*(\\d+)\\s*\\]');
    for (var i = range.start + 1; i < range.end; i++) {
      var m = ls[i].match(re);
      if (m) return [Number(m[1]), Number(m[2])];
    }
    return null;
  }

  function writeNumberPair(text, section, key, pair) {
    var ls = lines(text);
    var range = sectionRange(ls, section);
    var value = [Number(pair[0]) || 0, Number(pair[1]) || 0];
    var rendered = key + ' = [' + value[0] + ', ' + value[1] + ']';
    var re = new RegExp('^(\\s*)' + key + '\\s*=\\s*\\[.*\\]\\s*(#.*)?$');
    var i;
    if (range) {
      for (i = range.start + 1; i < range.end; i++) {
        var m = ls[i].match(re);
        if (m) {
          ls[i] = m[1] + rendered + (m[2] ? ' ' + m[2] : '');
          return ls.join('\n');
        }
      }
      var at = range.end;
      while (at - 1 > range.start && /^\s*$/.test(ls[at - 1])) at--;
      ls.splice(at, 0, rendered);
      return ls.join('\n');
    }
    while (ls.length && /^\s*$/.test(ls[ls.length - 1])) ls.pop();
    ls.push('', '[' + section + ']', rendered, '');
    return ls.join('\n');
  }

  // ---- [app_patch_levels."package@user"] --------------------------------

  function readAppProfiles(text) {
    var ls = lines(text);
    var profiles = [];
    for (var i = 0; i < ls.length; i++) {
      var m = ls[i].match(SECTION_RE);
      if (!m) continue;
      var name = m[1];
      if (name.indexOf('app_patch_levels.') !== 0) continue;
      var target = unquote(name.slice('app_patch_levels.'.length));
      var profile = { target: target, os: '', vendor: '', boot: '', extra: [] };
      for (var j = i + 1; j < ls.length; j++) {
        if (SECTION_RE.test(ls[j])) break;
        var kv = ls[j].match(/^\s*([A-Za-z0-9_\-]+)\s*=\s*(.*)$/);
        if (!kv) {
          if (!/^\s*$/.test(ls[j])) profile.extra.push(ls[j]);
          continue;
        }
        var value = stripComment(kv[2]);
        var key = kv[1];
        if (key === 'os_patchlevel' || key === 'vendor_patchlevel' || key === 'boot_patchlevel') {
          profile[key.slice(0, key.indexOf('_'))] = unquote(value);
        } else {
          profile.extra.push(ls[j]);
        }
      }
      profiles.push(profile);
      i = j - 1;
    }
    return profiles;
  }

  function writeAppProfiles(text, profiles) {
    var ls = lines(text);
    var kept = [];
    for (var i = 0; i < ls.length; i++) {
      var m = ls[i].match(SECTION_RE);
      if (m && m[1].indexOf('app_patch_levels.') === 0) {
        i++;
        while (i < ls.length && !SECTION_RE.test(ls[i])) i++;
        i--;
        continue;
      }
      kept.push(ls[i]);
    }
    while (kept.length && /^\s*$/.test(kept[kept.length - 1])) kept.pop();

    (profiles || []).forEach(function (profile) {
      if (!profile || !profile.target) return;
      kept.push('');
      kept.push('[app_patch_levels.' + quote(profile.target) + ']');
      ['os', 'vendor', 'boot'].forEach(function (slot) {
        var value = String(profile[slot] == null ? '' : profile[slot]).trim();
        if (!value) return;
        kept.push(
          (slot === 'os' ? 'os_patchlevel' : slot === 'vendor' ? 'vendor_patchlevel' : 'boot_patchlevel') +
            ' = ' +
            quote(value)
        );
      });
      (profile.extra || []).forEach(function (line) {
        kept.push(line);
      });
    });
    kept.push('');
    return kept.join('\n');
  }

  // ---- validation -------------------------------------------------------

  function validTarget(target) {
    var text = String(target || '').trim();
    var packageName = text;
    var user = null;
    if (text.indexOf('@') >= 0) {
      var at = text.split('@');
      if (at.length !== 2 || !/^\d+$/.test(at[1]) || at[1].length > 10) return false;
      user = Number(at[1]);
      if (String(user) !== at[1]) return false;
      packageName = at[0];
    }
    if (user !== null && user > 2147483647 / 100000) return false;
    var parts = packageName.split('.');
    return parts.every(function (part) {
      return /^[A-Za-z_][A-Za-z0-9_]*$/.test(part);
    });
  }

  function validPatchValue(slot, value) {
    var text = String(value || '').trim();
    if (!text || text === 'auto') return true;
    if (/^\d{4}-\d{2}-\d{2}$/.test(text)) {
      var d = new Date(text + 'T00:00:00Z');
      return !isNaN(d.getTime()) && d.toISOString().slice(0, 10) === text;
    }
    if (slot === 'boot' && /^\d{1,10}$/.test(text)) {
      return Number(text) <= 4294967295;
    }
    return false;
  }

  function validDelayPair(pair) {
    var a = Number(pair[0]);
    var b = Number(pair[1]);
    return (
      isFinite(a) &&
      isFinite(b) &&
      a >= 0 &&
      b >= 0 &&
      a <= 250 &&
      b <= 250 &&
      a <= b
    );
  }

  KP.omkext = {
    readInlineMap: readInlineMap,
    writeInlineMap: writeInlineMap,
    renderInlineMap: renderInlineMap,
    readNumberPair: readNumberPair,
    writeNumberPair: writeNumberPair,
    readAppProfiles: readAppProfiles,
    writeAppProfiles: writeAppProfiles,
    validTarget: validTarget,
    validPatchValue: validPatchValue,
    validDelayPair: validDelayPair
  };
})(window);
