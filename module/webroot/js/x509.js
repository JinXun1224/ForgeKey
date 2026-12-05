/*
 * Minimal X.509 reader used to show the certificates inside keybox.xml.
 * It only exposes public fields: subject, issuer, serial, validity and a
 * SHA-256 fingerprint. Private keys are never touched.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else (root.KP = root.KP || {}).x509 = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // ---- SHA-256 (fallback when crypto.subtle is unavailable) --------------

  var K = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
  ];

  function rotr(x, n) {
    return (x >>> n) | (x << (32 - n));
  }

  function sha256(bytes) {
    var H = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
    var length = bytes.length;
    var paddedLength = (((length + 8) >> 6) + 1) << 6;
    var padded = new Uint8Array(paddedLength);
    padded.set(bytes);
    padded[length] = 0x80;
    var bitLength = length * 8;
    for (var i = 0; i < 8; i++) {
      padded[paddedLength - 1 - i] = (bitLength / Math.pow(2, 8 * i)) & 0xff;
    }

    var w = new Array(64);
    for (var offset = 0; offset < paddedLength; offset += 64) {
      for (var t = 0; t < 16; t++) {
        var j = offset + t * 4;
        w[t] = (padded[j] << 24) | (padded[j + 1] << 16) | (padded[j + 2] << 8) | padded[j + 3];
      }
      for (var t2 = 16; t2 < 64; t2++) {
        var s0 = rotr(w[t2 - 15], 7) ^ rotr(w[t2 - 15], 18) ^ (w[t2 - 15] >>> 3);
        var s1 = rotr(w[t2 - 2], 17) ^ rotr(w[t2 - 2], 19) ^ (w[t2 - 2] >>> 10);
        w[t2] = (w[t2 - 16] + s0 + w[t2 - 7] + s1) >>> 0;
      }
      var a = H[0], b = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], h = H[7];
      for (var t3 = 0; t3 < 64; t3++) {
        var S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
        var ch = (e & f) ^ (~e & g);
        var temp1 = (h + S1 + ch + K[t3] + w[t3]) >>> 0;
        var S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
        var maj = (a & b) ^ (a & c) ^ (b & c);
        var temp2 = (S0 + maj) >>> 0;
        h = g;
        g = f;
        f = e;
        e = (d + temp1) >>> 0;
        d = c;
        c = b;
        b = a;
        a = (temp1 + temp2) >>> 0;
      }
      H[0] = (H[0] + a) >>> 0;
      H[1] = (H[1] + b) >>> 0;
      H[2] = (H[2] + c) >>> 0;
      H[3] = (H[3] + d) >>> 0;
      H[4] = (H[4] + e) >>> 0;
      H[5] = (H[5] + f) >>> 0;
      H[6] = (H[6] + g) >>> 0;
      H[7] = (H[7] + h) >>> 0;
    }
    var out = '';
    for (var n = 0; n < 8; n++) out += ('00000000' + H[n].toString(16)).slice(-8);
    return out;
  }

  // ---- DER ---------------------------------------------------------------

  function readTLV(bytes, offset) {
    var start = offset;
    var tag = bytes[offset++];
    var first = bytes[offset++];
    var length;
    if (first === 0x80) throw new Error('indefinite length is not supported');
    if (first & 0x80) {
      var count = first & 0x7f;
      length = 0;
      for (var i = 0; i < count; i++) length = length * 256 + bytes[offset++];
    } else {
      length = first;
    }
    if (offset + length > bytes.length) throw new Error('truncated DER value');
    return { tag: tag, start: offset, end: offset + length, next: offset + length, header: start };
  }

  function hex(bytes, start, end) {
    var out = '';
    for (var i = start; i < end; i++) out += ('0' + bytes[i].toString(16)).slice(-2);
    return out.toUpperCase();
  }

  function decodeText(bytes, start, end) {
    var slice = bytes.subarray(start, end);
    if (typeof TextDecoder !== 'undefined') {
      try {
        return new TextDecoder('utf-8').decode(slice);
      } catch (e) {}
    }
    var out = '';
    for (var i = 0; i < slice.length; i++) out += String.fromCharCode(slice[i]);
    return out;
  }

  function oid(bytes, start, end) {
    if (start >= end) return '';
    var first = bytes[start];
    var parts = [Math.floor(first / 40), first % 40];
    var value = 0;
    for (var i = start + 1; i < end; i++) {
      value = value * 128 + (bytes[i] & 0x7f);
      if (!(bytes[i] & 0x80)) {
        parts.push(value);
        value = 0;
      }
    }
    return parts.join('.');
  }

  var OID_NAMES = {
    '2.5.4.3': 'CN',
    '2.5.4.4': 'SN',
    '2.5.4.5': 'serialNumber',
    '2.5.4.6': 'C',
    '2.5.4.7': 'L',
    '2.5.4.8': 'ST',
    '2.5.4.9': 'street',
    '2.5.4.10': 'O',
    '2.5.4.11': 'OU',
    '2.5.4.12': 'title',
    '2.5.4.42': 'GN',
    '1.2.840.113549.1.9.1': 'emailAddress',
    '0.9.2342.19200300.100.1.25': 'DC'
  };

  function readName(bytes, tlv) {
    var out = {};
    var set = readTLV(bytes, tlv.start);
    if (set.tag !== 0x30 && set.tag !== 0x31) return out;
    var cursor = tlv.start;
    while (cursor < tlv.end) {
      var entry = readTLV(bytes, cursor);
      cursor = entry.next;
      if (entry.tag !== 0x31) continue;
      var attrCursor = entry.start;
      while (attrCursor < entry.end) {
        var attr = readTLV(bytes, attrCursor);
        attrCursor = attr.next;
        if (attr.tag !== 0x30) continue;
        var oidTlv = readTLV(bytes, attr.start);
        var valueTlv = readTLV(bytes, oidTlv.next);
        var name = OID_NAMES[oid(bytes, oidTlv.start, oidTlv.end)];
        if (!name) continue;
        out[name] = decodeText(bytes, valueTlv.start, valueTlv.end);
      }
    }
    return out;
  }

  function parseTime(tlv, bytes) {
    var raw = decodeText(bytes, tlv.start, tlv.end).trim();
    var match = raw.match(/^(\d{2}|\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(?:\.\d+)?(Z|[+-]\d{4})?$/);
    if (!match) return null;
    var year = parseInt(match[1], 10);
    if (match[1].length === 2) year += year >= 50 ? 1900 : 2000;
    var date = new Date(
      Date.UTC(
        year,
        parseInt(match[2], 10) - 1,
        parseInt(match[3], 10),
        parseInt(match[4], 10),
        parseInt(match[5], 10),
        parseInt(match[6], 10)
      )
    );
    if (match[8] && match[8] !== 'Z') {
      var sign = match[8].charAt(0) === '-' ? -1 : 1;
      var hours = parseInt(match[8].slice(1, 3), 10);
      var minutes = parseInt(match[8].slice(3, 5), 10);
      date = new Date(date.getTime() - sign * (hours * 60 + minutes) * 60000);
    }
    return isNaN(date.getTime()) ? null : date;
  }

  function parsePem(pem) {
    var match = /-----BEGIN CERTIFICATE-----([\s\S]*?)-----END CERTIFICATE-----/.exec(pem);
    if (!match) return null;
    var body = match[1].replace(/\s+/g, '');
    var binary = typeof atob === 'function' ? atob(body) : null;
    if (binary === null) throw new Error('atob is not available');
    var bytes = new Uint8Array(binary.length);
    for (var i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  }

  function readExtensions(bytes, tbs) {
    var out = [];
    var cursor = tbs.start;
    while (cursor < tbs.end) {
      var tlv = readTLV(bytes, cursor);
      cursor = tlv.next;
      if (tlv.tag !== 0xa3) continue;
      var sequence = readTLV(bytes, tlv.start);
      if (sequence.tag !== 0x30) continue;
      var extCursor = sequence.start;
      while (extCursor < sequence.end) {
        var ext = readTLV(bytes, extCursor);
        extCursor = ext.next;
        if (ext.tag !== 0x30) continue;
        var oidTlv = readTLV(bytes, ext.start);
        var valueCursor = oidTlv.next;
        var critical = false;
        var valueTlv = readTLV(bytes, valueCursor);
        if (valueTlv.tag === 0x01) {
          critical = bytes[valueTlv.start] !== 0;
          valueCursor = valueTlv.next;
          valueTlv = readTLV(bytes, valueCursor);
        }
        if (valueTlv.tag !== 0x04) continue;
        out.push({
          oid: oid(bytes, oidTlv.start, oidTlv.end),
          critical: critical,
          value: hex(bytes, valueTlv.start, valueTlv.end)
        });
      }
    }
    return out;
  }

  function parseCertificate(bytes) {
    var outer = readTLV(bytes, 0);
    var tbs = readTLV(bytes, outer.start);
    var cursor = tbs.start;
    var version = 1;
    if (bytes[cursor] === 0xa0) {
      var versionTlv = readTLV(bytes, cursor);
      version = bytes[versionTlv.start] + 1;
      cursor = versionTlv.next;
    }
    var serialTlv = readTLV(bytes, cursor);
    cursor = serialTlv.next;
    var sigAlgTlv = readTLV(bytes, cursor);
    cursor = sigAlgTlv.next;
    var issuerTlv = readTLV(bytes, cursor);
    cursor = issuerTlv.next;
    var validityTlv = readTLV(bytes, cursor);
    cursor = validityTlv.next;
    var subjectTlv = readTLV(bytes, cursor);

    var notBeforeTlv = readTLV(bytes, validityTlv.start);
    var notAfterTlv = readTLV(bytes, notBeforeTlv.next);

    var algorithm = '';
    try {
      var algoOid = readTLV(bytes, sigAlgTlv.start);
      algorithm = oid(bytes, algoOid.start, algoOid.end);
    } catch (e) {}

    var subject = readName(bytes, subjectTlv);
    var issuer = readName(bytes, issuerTlv);
    var extensions = readExtensions(bytes, tbs);
    var attestation = extensions.some(function (extension) {
      return extension.oid === '1.3.6.1.4.1.11129.2.1.17';
    });

    return {
      version: version,
      serial: hex(bytes, serialTlv.start, serialTlv.end),
      subject: subject,
      issuer: issuer,
      signatureAlgorithm: algorithm,
      notBefore: parseTime(notBeforeTlv, bytes),
      notAfter: parseTime(notAfterTlv, bytes),
      extensions: extensions,
      attestation: attestation,
      fingerprint: sha256(bytes),
      der: bytes
    };
  }

  var ALGORITHM_NAMES = {
    '1.2.840.113549.1.1.11': 'SHA256-RSA',
    '1.2.840.113549.1.1.12': 'SHA384-RSA',
    '1.2.840.113549.1.1.13': 'SHA512-RSA',
    '1.2.840.10045.4.3.2': 'ECDSA-SHA256',
    '1.2.840.10045.4.3.3': 'ECDSA-SHA384',
    '1.2.840.10045.4.3.4': 'ECDSA-SHA512'
  };

  function displayName(name) {
    if (!name) return '';
    if (name.CN) return name.CN;
    if (name.O) return name.O;
    return Object.keys(name)
      .map(function (key) {
        return key + '=' + name[key];
      })
      .join(', ');
  }

  return {
    sha256: sha256,
    parsePem: parsePem,
    parseCertificate: parseCertificate,
    parseCertificatePem: function (pem) {
      var bytes = parsePem(pem);
      return bytes ? parseCertificate(bytes) : null;
    },
    displayName: displayName,
    algorithmName: function (oidValue) {
      return ALGORITHM_NAMES[oidValue] || oidValue || '';
    }
  };
});