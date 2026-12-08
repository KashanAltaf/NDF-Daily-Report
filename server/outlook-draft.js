'use strict';

var fs = require('fs');
var os = require('os');
var path = require('path');
var crypto = require('crypto');
var spawn = require('child_process').spawn;

var TO = '"Amal Alshakrah" <amal.alshakrah@namipay.com.sa>';
var CC = '"Nami Team" <nami.team@veroke.com>; "Zeeshan Ahmed" <zeeshan.ahmed@veroke.com>';
var SUBJECT = 'QA Daily Report \u2013 NDF';

function isLoopback(req) {
  var addr = (req.socket && req.socket.remoteAddress) || '';
  return addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1';
}

function encodeSubject(value) {
  var text = String(value || '');
  if (/^[\t\x20-\x7E]*$/.test(text)) return text;
  return '=?UTF-8?B?' + Buffer.from(text, 'utf8').toString('base64') + '?=';
}

function buildUnsentEml(html) {
  var body = Buffer.from(String(html), 'utf8').toString('base64').replace(/(.{76})/g, '$1\r\n');
  return [
    'X-Unsent: 1',
    'MIME-Version: 1.0',
    'To: ' + TO,
    'Cc: ' + CC,
    'Subject: ' + encodeSubject(SUBJECT),
    'Content-Type: text/html; charset="utf-8"',
    'Content-Transfer-Encoding: base64',
    '',
    body,
    ''
  ].join('\r\n');
}

function openOutlookDraft(html) {
  return new Promise(function (resolve, reject) {
    if (process.platform !== 'win32') {
      var platformErr = new Error('Opening an Outlook draft only works from the local Windows report server.');
      platformErr.status = 400;
      reject(platformErr);
      return;
    }

    var htmlText = String(html || '');
    if (!htmlText.trim()) {
      var emptyErr = new Error('Report HTML is empty.');
      emptyErr.status = 400;
      reject(emptyErr);
      return;
    }
    if (htmlText.length > 8 * 1024 * 1024) {
      var sizeErr = new Error('Report HTML is too large to open in Outlook.');
      sizeErr.status = 413;
      reject(sizeErr);
      return;
    }

    var emlPath = path.join(os.tmpdir(), 'ndf-outlook-draft-' + crypto.randomBytes(8).toString('hex') + '.eml');
    try {
      fs.writeFileSync(emlPath, buildUnsentEml(htmlText));
    } catch (writeErr) {
      writeErr.status = 500;
      reject(writeErr);
      return;
    }

    // X-Unsent opens a compose window in the new Outlook. Display only; nothing is sent.
    var child = spawn('cmd.exe', ['/c', 'start', '', emlPath], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true
    });
    child.on('error', function (err) {
      err.status = 500;
      reject(err);
    });
    child.unref();
    resolve({ ok: true, displayed: true, sent: false });
  });
}

module.exports = {
  isLoopback: isLoopback,
  openOutlookDraft: openOutlookDraft,
  TO: TO,
  CC: CC,
  SUBJECT: SUBJECT
};
