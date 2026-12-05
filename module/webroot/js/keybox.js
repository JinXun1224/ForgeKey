/* keybox.xml reader: structure, certificate chains, health and chain shape. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./x509.js'));
  else (root.KP = root.KP || {}).keybox = factory((root.KP = root.KP || {}).x509);
})(typeof self !== 'undefined' ? self : this, function (x509) {
  'use strict';

  function msg(zh, en) {
    return typeof t === 'function' ? t(zh, en) : zh;
  }

  function regexParse(text) {
    var deviceIds = [];
    var keys = [];
    var keyboxRe = /<Keybox\b([^>]*)>([\s\S]*?)<\/Keybox>/g;
    var match;
    while ((match = keyboxRe.exec(text)) !== null) {
      var attrs = match[1] || '';
      var device = /DeviceID="([^"]*)"/.exec(attrs);
      if (device && deviceIds.indexOf(device[1]) < 0) deviceIds.push(device[1]);
    }
    var keyRe = /<Key\s+algorithm="([^"]+)"\s*>([\s\S]*?)<\/Key>/g;
    while ((match = keyRe.exec(text)) !== null) {
      var body = match[2] || '';
      var certs = [];
      var certRe = /<Certificate\b[^>]*>([\s\S]*?)<\/Certificate>/g;
      var certMatch;
      while ((certMatch = certRe.exec(body)) !== null) certs.push(certMatch[1]);
      var privateKeys = (body.match(/<PrivateKey\b/g) || []).length;
      keys.push({
        algorithm: match[1],
        certs: certs,
        privateKeys: privateKeys,
        certChainCount: certs.length
      });
    }
    return { deviceIds: deviceIds, keys: keys };
  }

  function domParse(text) {
    if (typeof DOMParser === 'undefined') return null;
    var doc;
    try {
      doc = new DOMParser().parseFromString(text, 'application/xml');
    } catch (e) {
      return null;
    }
    if (!doc || doc.getElementsByTagName('parsererror').length) return null;
    if (!doc.getElementsByTagName('AndroidAttestation').length) return null;

    var deviceIds = [];
    var keyboxEls = doc.getElementsByTagName('Keybox');
    for (var i = 0; i < keyboxEls.length; i++) {
      var device = keyboxEls[i].getAttribute('DeviceID');
      if (device && deviceIds.indexOf(device) < 0) deviceIds.push(device);
    }

    var keys = [];
    var keyEls = doc.getElementsByTagName('Key');
    for (var k = 0; k < keyEls.length; k++) {
      var el = keyEls[k];
      var certs = [];
      var certEls = el.getElementsByTagName('Certificate');
      for (var c = 0; c < certEls.length; c++) certs.push(certEls[c].textContent || '');
      keys.push({
        algorithm: el.getAttribute('algorithm') || '',
        certs: certs,
        privateKeys: el.getElementsByTagName('PrivateKey').length,
        certChainCount: certs.length
      });
    }
    return { deviceIds: deviceIds, keys: keys };
  }

  function displayName(name) {
    return x509.displayName(name) || '';
  }

  function chainShape(parsed) {
    var names = [];
    var deviceIds = parsed.deviceIds || [];
    parsed.keys.forEach(function (key) {
      key.certs.forEach(function (cert) {
        names.push(displayName(cert.subject));
        names.push(displayName(cert.issuer));
      });
    });
    var blob = names.join('|');
    if (/Remote Key Provisioning|Google Hardware Attestation Root|Google RKP|RKP/i.test(blob)) return 'rkp';
    if (/StrongBox/i.test(blob)) return 'strongbox';
    if (/Trusted Execution|TEE/i.test(blob)) return 'tee';
    if (/Software Attestation|Android Keystore Software|AOSP Software/i.test(blob)) return 'software';
    if (deviceIds.some(function (id) { return /^sw$/i.test(id); })) return 'software';
    return 'unknown';
  }

  function chainLinks(parsed) {
    var errors = [];
    parsed.keys.forEach(function (key, keyIndex) {
      for (var i = 0; i + 1 < key.certs.length; i++) {
        var child = key.certs[i];
        var parent = key.certs[i + 1];
        var forward = displayName(child.issuer) === displayName(parent.subject);
        var reverse = displayName(child.subject) === displayName(parent.issuer);
        if (!forward && !reverse) {
          errors.push(msg('证书链断开：', 'Certificate chain is not linked: ') + 'key#' + keyIndex + ' #' + i);
        }
      }
    });
    return errors;
  }

  function parse(text) {
    var normalized = String(text || '').replace(/^\uFEFF/, '');
    var result = {
      ok: true,
      errors: [],
      keys: [],
      deviceIds: [],
      totalCerts: 0,
      parsedCerts: 0,
      privateKeys: 0,
      revoked: (normalized.match(/<Revocation/g) || []).length,
      hasRoot: normalized.indexOf('<AndroidAttestation') >= 0 || normalized.indexOf('<Keybox') >= 0,
      hasEnd: normalized.indexOf('</AndroidAttestation>') >= 0 || normalized.indexOf('</Keybox>') >= 0,
      chainShape: 'unknown',
      attestation: false,
      expired: false,
      daysRemaining: null
    };

    var structure = domParse(normalized) || regexParse(normalized);
    if (!structure.keys.length) {
      result.ok = false;
      result.errors.push({ message: msg('找不到 <Key algorithm="…"> 证书链', 'No <Key algorithm="…"> certificate chain found') });
      return result;
    }
    result.deviceIds = structure.deviceIds || [];
    structure.keys.forEach(function (key) {
      var entry = {
        algorithm: key.algorithm,
        privateKeys: key.privateKeys,
        certs: [],
        errors: []
      };
      result.privateKeys += key.privateKeys;
      key.certs.forEach(function (pem) {
        result.totalCerts++;
        var info = null;
        try {
          info = x509.parseCertificatePem(pem);
        } catch (error) {
          entry.errors.push(String(error.message || error));
        }
        if (!info) {
          entry.errors.push(msg('证书解析失败', 'Certificate parse failed'));
          return;
        }
        result.parsedCerts++;
        entry.certs.push(info);
      });
      result.keys.push(entry);
    });

    if (!result.hasRoot || !result.hasEnd) {
      result.ok = false;
      result.errors.push({ message: msg('根标签 <AndroidAttestation> 缺失或不完整', 'Missing or incomplete <AndroidAttestation> root tag') });
    }
    var hasEc = result.keys.some(function (key) {
      return key.algorithm === 'ecdsa' && key.certs.length > 0;
    });
    if (!hasEc) {
      result.ok = false;
      result.errors.push({ message: msg('没有可用的 ECDSA 证书链', 'No usable ECDSA certificate chain') });
    }
    if (result.privateKeys === 0) {
      result.ok = false;
      result.errors.push({ message: msg('没有 <PrivateKey>', 'No <PrivateKey> element') });
    }
    result.keys.forEach(function (key) {
      if (key.certs.length === 0) result.ok = false;
      key.errors.forEach(function (message) {
        result.errors.push({ message: (key.algorithm || '?') + ': ' + message });
      });
    });

    var linkErrors = chainLinks(result);
    linkErrors.forEach(function (message) {
      result.errors.push({ message: message });
    });
    result.chainShape = chainShape(result);
    result.attestation = result.keys.some(function (key) {
      return key.certs.some(function (cert) {
        return cert.attestation === true;
      });
    });
    var leaf = result.keys[0] && result.keys[0].certs[0];
    if (leaf) {
      result.expired = !!(leaf.notAfter && leaf.notAfter.getTime() < Date.now());
      result.daysRemaining = leaf.notAfter
        ? Math.floor((leaf.notAfter.getTime() - Date.now()) / 86400000)
        : null;
    }
    return result;
  }

  function validate(text) {
    var parsed = parse(text);
    return { ok: parsed.ok && parsed.errors.length === 0, errors: parsed.errors, parsed: parsed };
  }

  function healthReport(text) {
    var parsed = parse(text);
    var issues = [];
    var score = 100;
    if (!parsed.ok) {
      score -= 40;
      parsed.errors.forEach(function (error) {
        issues.push({ tone: 'bad', text: error.message });
      });
    }
    if (!parsed.attestation) {
      score -= 25;
      issues.push({ tone: 'bad', text: msg('叶子证书缺少 Android attestation 扩展', 'Leaf certificate is missing the Android attestation extension') });
    }
    if (parsed.chainShape === 'software') {
      score -= 20;
      issues.push({ tone: 'warn', text: msg('当前是软件 attestation 链，不是 TEE/RKP 链', 'The chain is software attestation, not TEE/RKP') });
    } else if (parsed.chainShape === 'unknown') {
      score -= 10;
      issues.push({ tone: 'warn', text: msg('无法识别证书链形态', 'Certificate chain shape is unknown') });
    }
    if (parsed.expired) {
      score -= 35;
      issues.push({ tone: 'bad', text: msg('叶子证书已过期', 'Leaf certificate has expired') });
    } else if (parsed.daysRemaining !== null && parsed.daysRemaining < 30) {
      score -= 15;
      issues.push({ tone: 'warn', text: msg('叶子证书将在 30 天内过期', 'Leaf certificate expires within 30 days') });
    }
    if (parsed.privateKeys === 0) {
      score -= 20;
      issues.push({ tone: 'bad', text: msg('没有私钥，无法用于签名', 'No private key is available for signing') });
    }
    var status = score >= 90 ? 'ok' : score >= 60 ? 'warn' : 'bad';
    return {
      score: Math.max(0, score),
      status: status,
      chainShape: parsed.chainShape,
      attestation: parsed.attestation,
      expired: parsed.expired,
      daysRemaining: parsed.daysRemaining,
      totalCerts: parsed.totalCerts,
      privateKeys: parsed.privateKeys,
      deviceIds: parsed.deviceIds,
      issues: issues,
      parsed: parsed
    };
  }

  return {
    parse: parse,
    validate: validate,
    healthReport: healthReport,
    chainShape: chainShape,
    displayName: displayName
  };
});