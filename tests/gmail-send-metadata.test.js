const fs = require('fs');
const path = require('path');
const src = fs.readFileSync(path.join(__dirname, '..', 'extension', 'compose.js'), 'utf8');
const start = src.indexOf('function extractRfcMessageId(text)');
const end = src.indexOf('function prunePendingRfcCaptures()', start);
if (start < 0 || end < 0) { console.log('FAIL could not extract Gmail send metadata helpers'); process.exit(1); }
const fnSrc = src.slice(start, end);
const { extractRfcMessageId, extractPermMsgId, extractGmailIkFromUrl } = new Function(fnSrc + '\nreturn { extractRfcMessageId, extractPermMsgId, extractGmailIkFromUrl };')();
let pass = 0, fail = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' :: ' + JSON.stringify(extra) : ''));
  if (cond) pass += 1; else fail += 1;
}
check('extract direct Message-ID header', extractRfcMessageId('Message-ID: <abc@example.com>') === '<abc@example.com>', extractRfcMessageId('Message-ID: <abc@example.com>'));
check('extract bare Message-ID token', extractRfcMessageId('foo message-id="abc@example.com" bar') === '<abc@example.com>', extractRfcMessageId('foo message-id="abc@example.com" bar'));
check('extract jsonish rfc822msgid', extractRfcMessageId('{"rfc822msgid":"<xyz@example.com>"}') === '<xyz@example.com>', extractRfcMessageId('{"rfc822msgid":"<xyz@example.com>"}'));
check('extract html-escaped Message-ID', extractRfcMessageId('Message-ID: &lt;abc@example.com&gt;') === '<abc@example.com>', extractRfcMessageId('Message-ID: &lt;abc@example.com&gt;'));
check('extract permmsgid token', extractPermMsgId('blah permmsgid=msg-f:12345 more') === 'msg-f:12345', extractPermMsgId('blah permmsgid=msg-f:12345 more'));
check('extract msg-a token', extractPermMsgId('msg-a:r-123_456') === 'msg-a:r-123_456', extractPermMsgId('msg-a:r-123_456'));
check('extract ik query param', extractGmailIkFromUrl('https://mail.google.com/mail/u/0/?ik=680d87edf6&view=om') === '680d87edf6', extractGmailIkFromUrl('https://mail.google.com/mail/u/0/?ik=680d87edf6&view=om'));
check('extract ik from token payload', extractGmailIkFromUrl('https://mail.google.com/mail/u/0/data?token=%5B%22cftp%22,%22680d87edf6%22,%22gmail.build%22%5D') === '680d87edf6', extractGmailIkFromUrl('https://mail.google.com/mail/u/0/data?token=%5B%22cftp%22,%22680d87edf6%22,%22gmail.build%22%5D'));
console.log(`RESULT pass=${pass} fail=${fail}`);
process.exit(fail ? 1 : 0);
