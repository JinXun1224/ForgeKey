/*
 * Minimal, document-preserving TOML editor for the two OhMyKeymint files.
 *
 * It intentionally does NOT re-serialise the whole document: only the keys the
 * panel edits are replaced, every other byte (comments, spacing, the generated
 * [crypto] secrets) is kept exactly as it was read. That matters because
 * config.toml contains key material that must never be regenerated.
 *
 * Supported subset (which is what OhMyKeymint writes and documents):
 *   - [section] headers
 *   - key = "string" | 'literal' | true | false | integer
 *   - key = [ "a", "b", ] including multi-line arrays and comments
 * Anything else is preserved verbatim.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else (root.KP = root.KP || {}).toml = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var SECTION_RE = /^\s*\[\s*([^\]]+?)\s*\]\s*(?:#.*)?$/;
  var KEY_RE = /^([ \t]*)([A-Za-z0-9_\-]+)([ \t]*=[ \t]*)(.*)$/;
  var BOM = '\uFEFF';

  function msg(zh, en) {
    return typeof t === 'function' ? t(zh, en) : zh;
  }

  function normalize(text) {
    if (typeof text !== 'string') text = '';
    if (text.charAt(0) === BOM) text = text.slice(1);
    return text.replace(/\r\n?/g, '\n');
  }

  // Length of the part of `line` before a comment marker outside strings.
  function codeLength(line) {
    var quote = null;
    var escaped = false;
    for (var i = 0; i < line.length; i++) {
      var ch = line[i];
      if (quote) {
        if (escaped) escaped = false;
        else if (ch === '\\' && quote === '"') escaped = true;
        else if (ch === quote) quote = null;
        continue;
      }
      if (ch === '"' || ch === "'") quote = ch;
      else if (ch === '#') return i;
    }
    return line.length;
  }

  function stripComment(line) {
    return line.slice(0, codeLength(line));
  }

  // Finds the closing bracket of an array value that starts at `startCol` of
  // line `startLine`. Returns { endLine, closeCol } or null.
  function findArrayEnd(lines, startLine, startCol) {
    var quote = null;
    var escaped = false;
    var depth = 0;
    for (var line = startLine; line < lines.length; line++) {
      var text = lines[line];
      for (var i = line === startLine ? startCol : 0; i < text.length; i++) {
        var ch = text[i];
        if (quote) {
          if (escaped) escaped = false;
          else if (ch === '\\' && quote === '"') escaped = true;
          else if (ch === quote) quote = null;
          continue;
        }
        if (ch === '"' || ch === "'") {
          quote = ch;
          continue;
        }
        if (ch === '#') break;
        if (ch === '[') depth++;
        else if (ch === ']') {
          depth--;
          if (depth === 0) return { endLine: line, closeCol: i };
          if (depth < 0) return null;
        }
      }
    }
    return null;
  }

  function unescapeBasic(body) {
    var out = '';
    for (var i = 0; i < body.length; i++) {
      var ch = body[i];
      if (ch !== '\\') {
        out += ch;
        continue;
      }
      var next = body[++i];
      if (next === undefined) break;
      switch (next) {
        case 'b': out += '\b'; break;
        case 't': out += '\t'; break;
        case 'n': out += '\n'; break;
        case 'f': out += '\f'; break;
        case 'r': out += '\r'; break;
        case '"': out += '"'; break;
        case '\\': out += '\\'; break;
        case 'u':
        case 'U': {
          var len = next === 'u' ? 4 : 8;
          var hex = body.substr(i + 1, len);
          if (hex.length !== len || !/^[0-9A-Fa-f]+$/.test(hex)) return out + next;
          out += String.fromCodePoint(parseInt(hex, 16));
          i += len;
          break;
        }
        default:
          out += next;
      }
    }
    return out;
  }

  function parseScalar(raw) {
    var text = raw.trim();
    if (!text) return { kind: 'raw', value: '' };
    if (text.charAt(0) === '"') {
      if (text.length < 2 || text.charAt(text.length - 1) !== '"') return { kind: 'raw', value: text };
      return { kind: 'string', value: unescapeBasic(text.slice(1, -1)) };
    }
    if (text.charAt(0) === "'") {
      if (text.length < 2 || text.charAt(text.length - 1) !== "'") return { kind: 'raw', value: text };
      return { kind: 'string', value: text.slice(1, -1) };
    }
    if (text === 'true' || text === 'false') return { kind: 'boolean', value: text === 'true' };
    if (/^[+-]?\d+$/.test(text)) return { kind: 'integer', value: parseInt(text, 10) };
    if (/^[+-]?(\d+\.\d+|\d+[eE][+-]?\d+)$/.test(text)) return { kind: 'float', value: parseFloat(text) };
    return { kind: 'raw', value: text };
  }

  function parseArray(raw) {
    var code = raw
      .split('\n')
      .map(stripComment)
      .join('\n');
    var open = code.indexOf('[');
    if (open < 0) return null;
    if (code.slice(-1) !== ']') return null;
    var body = code.slice(open + 1, -1);
    var items = [];
    var re = /"((?:[^"\\]|\\.)*)"|'([^']*)'/g;
    var m;
    while ((m = re.exec(body)) !== null) {
      items.push(m[1] !== undefined ? unescapeBasic(m[1]) : m[2]);
    }
    return items;
  }

  function scan(text) {
    var lines = normalize(text).split('\n');
    var entries = Object.create(null);
    var order = [];
    var errors = [];
    var section = '';
    var i = 0;

    while (i < lines.length) {
      var line = lines[i];
      if (/^\s*$/.test(line) || /^\s*#/.test(line)) {
        i++;
        continue;
      }

      var sec = line.match(SECTION_RE);
      if (sec) {
        section = sec[1];
        i++;
        continue;
      }

      var m = line.match(KEY_RE);
      if (!m) {
        errors.push({ line: i + 1, message: 'unrecognized line: ' + line.trim().slice(0, 60) });
        i++;
        continue;
      }

      var key = m[2];
      var start = i;
      var end = i;
      var valueStartCol = m[1].length + m[2].length + m[3].length;
      var trailingComment = '';
      var rawValue;

      if (lines[i].slice(valueStartCol).replace(/^\s+/, '').charAt(0) === '[') {
        var found = findArrayEnd(lines, i, valueStartCol);
        if (!found) {
          errors.push({ line: i + 1, message: 'unterminated array for key "' + key + '"' });
          end = i;
          rawValue = lines[i].slice(valueStartCol);
        } else {
          end = found.endLine;
          rawValue =
            lines[start].slice(valueStartCol) +
            (end > start ? '\n' + lines.slice(start + 1, end + 1).join('\n') : '');
          rawValue = rawValue.slice(0, rawValue.length - (lines[end].length - found.closeCol - 1));
          trailingComment = lines[end].slice(found.closeCol + 1).trim();
        }
      } else {
        rawValue = lines[i].slice(0, codeLength(lines[i])).slice(valueStartCol);
        var tail = lines[i].slice(codeLength(lines[i])).trim();
        if (tail.charAt(0) === '#') trailingComment = tail;
      }

      var id = (section ? section + '.' : '') + key;
      if (entries[id]) errors.push({ line: start + 1, message: 'duplicate key "' + id + '"' });

      entries[id] = {
        section: section,
        key: key,
        start: start,
        end: end,
        indent: m[1],
        trailingComment: trailingComment,
        rawValue: rawValue
      };
      order.push(id);
      i = end + 1;
    }

    return { lines: lines, entries: entries, order: order, errors: errors };
  }

  function escapeBasic(value) {
    return String(value)
      .replace(/\\/g, '\\\\')
      .replace(/"/g, '\\"')
      .replace(/\n/g, '\\n')
      .replace(/\r/g, '\\r')
      .replace(/\t/g, '\\t')
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, function (c) {
        return '\\u' + ('000' + c.charCodeAt(0).toString(16)).slice(-4);
      });
  }

  function renderArray(items, indent) {
    if (!items.length) return '[]';
    var inner = indent + '  ';
    return (
      '[\n' +
      items
        .map(function (item) {
          return inner + '"' + escapeBasic(item) + '",';
        })
        .join('\n') +
      '\n' +
      indent +
      ']'
    );
  }

  function renderValue(value, indent) {
    if (Array.isArray(value)) return renderArray(value.map(String), indent);
    if (typeof value === 'boolean') return value ? 'true' : 'false';
    if (typeof value === 'number') return String(value);
    return '"' + escapeBasic(value == null ? '' : value) + '"';
  }

  function entryOf(doc, section, key) {
    return doc.entries[(section ? section + '.' : '') + key] || null;
  }

  function get(text, section, key) {
    var doc = typeof text === 'string' ? scan(text) : text;
    var entry = entryOf(doc, section || '', key);
    if (!entry) return undefined;
    var raw = entry.rawValue.trim();
    if (raw.charAt(0) === '[') return parseArray(entry.rawValue) || undefined;
    var scalar = parseScalar(raw);
    if (scalar.kind === 'raw') return undefined;
    return scalar.value;
  }

  function getRaw(text, section, key) {
    var doc = typeof text === 'string' ? scan(text) : text;
    var entry = entryOf(doc, section || '', key);
    return entry ? entry.rawValue.trim() : undefined;
  }

  function has(text, section, key) {
    var doc = typeof text === 'string' ? scan(text) : text;
    return !!entryOf(doc, section || '', key);
  }

  function firstSectionLine(doc) {
    for (var i = 0; i < doc.lines.length; i++) {
      if (SECTION_RE.test(doc.lines[i])) return i;
    }
    return doc.lines.length;
  }

  function sectionRange(doc, section) {
    var header = -1;
    for (var i = 0; i < doc.lines.length; i++) {
      var m = doc.lines[i].match(SECTION_RE);
      if (m && m[1] === section) {
        header = i;
        break;
      }
    }
    if (header < 0) return null;
    var end = doc.lines.length;
    for (var j = header + 1; j < doc.lines.length; j++) {
      if (SECTION_RE.test(doc.lines[j])) {
        end = j;
        break;
      }
    }
    return { start: header, end: end };
  }

  function insertLine(doc, section, key, rendered) {
    var lines = doc.lines.slice();
    var line = key + ' = ' + rendered;

    if (section) {
      var range = sectionRange(doc, section);
      if (range) {
        var at = range.end;
        for (var i = range.end - 1; i > range.start; i--) {
          if (!/^\s*$/.test(lines[i])) {
            at = i + 1;
            break;
          }
        }
        lines.splice(at, 0, line);
        return lines.join('\n');
      }
      while (lines.length && /^\s*$/.test(lines[lines.length - 1])) lines.pop();
      if (lines.length) lines.push('');
      lines.push('[' + section + ']', line, '');
      return lines.join('\n');
    }

    // Root key: before the first section header.
    var header = firstSectionLine(doc);
    var at2 = 0;
    for (var j = 0; j < header; j++) {
      if (!/^\s*$/.test(lines[j])) at2 = j + 1;
    }
    if (at2 > 0 && !/^\s*$/.test(lines[at2] || '')) lines.splice(at2, 0, '', line);
    else lines.splice(at2, 0, line);
    return lines.join('\n');
  }

  function set(text, section, key, value) {
    section = section || '';
    var doc = scan(text);
    if (doc.errors.length) {
      throw new Error(msg('TOML 结构异常，已拒绝写入: ', 'Refusing to write, TOML is malformed: ') + doc.errors[0].message);
    }

    var entry = entryOf(doc, section, key);
    if (!entry) {
      var inserted = insertLine(doc, section, key, renderValue(value, ''));
      var check = scan(inserted);
      if (check.errors.length) throw new Error(msg('写入后校验失败: ', 'Validation after write failed: ') + check.errors[0].message);
      if (get(check, section, key) === undefined) throw new Error(msg('写入后未能读回 ', 'Could not read back ') + key);
      return inserted;
    }

    var lines = doc.lines.slice();
    var rendered = renderValue(value, entry.indent);
    var replacement = entry.indent + key + ' = ' + rendered;
    if (entry.trailingComment) {
      var parts = replacement.split('\n');
      parts[parts.length - 1] += ' ' + entry.trailingComment;
      replacement = parts.join('\n');
    }
    lines.splice.apply(lines, [entry.start, entry.end - entry.start + 1].concat(replacement.split('\n')));
    var next = lines.join('\n');

    var check2 = scan(next);
    if (check2.errors.length) throw new Error(msg('写入后校验失败: ', 'Validation after write failed: ') + check2.errors[0].message);
    if (get(check2, section, key) === undefined) throw new Error(msg('写入后未能读回 ', 'Could not read back ') + key);
    return next;
  }

  function sections(text) {
    var doc = scan(text);
    var seen = [];
    doc.lines.forEach(function (line) {
      var m = line.match(SECTION_RE);
      if (m && seen.indexOf(m[1]) < 0) seen.push(m[1]);
    });
    return seen;
  }

  function validate(text) {
    var doc = scan(normalize(text));
    var problems = doc.errors.slice();
    if (!doc.entries['version']) problems.push({ line: 1, message: 'missing version' });
    return problems;
  }

  return {
    normalize: normalize,
    scan: scan,
    get: get,
    getRaw: getRaw,
    has: has,
    set: set,
    sections: sections,
    validate: validate,
    renderValue: renderValue,
    escapeBasic: escapeBasic
  };
});