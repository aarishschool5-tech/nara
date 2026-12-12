'use strict';
const b64url = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
document.getElementById('gen').addEventListener('click', async () => {
  const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const pub = new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey)); // 65-byte uncompressed point
  const jwk = await crypto.subtle.exportKey('jwk', kp.privateKey);                 // jwk.d = 32-byte private scalar
  document.getElementById('pub').value = b64url(pub);
  document.getElementById('priv').value = jwk.d;
  document.getElementById('cron').value = b64url(crypto.getRandomValues(new Uint8Array(32)));
  document.getElementById('out').hidden = false;
});
