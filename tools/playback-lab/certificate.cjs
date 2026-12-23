const { execFileSync } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const { writeFileSync } = require('node:fs');
const { join } = require('node:path');
const { isIPv4 } = require('node:net');

function privateIP(ip) {
  return isIPv4(ip) && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip);
}
module.exports = privateIP;

if (require.main === module) {
  const [, , cwd, ip] = process.argv;
  if (!privateIP(ip) && ip !== '127.0.0.1') throw Error('Expected a private IPv4 address');
  const openssl = (args, input) => execFileSync(join(process.env.ProgramFiles, 'Git/usr/bin/openssl.exe'),
    args.split(' '), { cwd, input });
  const name = 'Saturn-Lab-' + randomBytes(5).toString('hex');
  const generate = () => openssl('genpkey -algorithm EC -pkeyopt ec_paramgen_curve:P-256');
  const root = Buffer.from(randomBytes(32).toString('hex') + '\n');
  openssl('genpkey -algorithm EC -pkeyopt ec_paramgen_curve:P-256 -aes256 -pass stdin -out encrypted.pem', root);
  try {
    openssl('req -new -x509 -sha256 -days 1 -key encrypted.pem -passin stdin -subj /CN=' + name +
      ' -addext basicConstraints=critical,CA:TRUE,pathlen:0 -addext keyUsage=critical,keyCertSign,cRLSign -out root.pem', root);
    openssl('x509 -in root.pem -outform DER -out Saturn-Lab.cer');
    writeFileSync(join(cwd, 'key.pem'), generate(), { flag: 'wx' });
    openssl('req -new -key key.pem -subj /CN=' + ip + ' -out leaf.csr');
    writeFileSync(join(cwd, 'extensions.txt'), [
      'basicConstraints=critical,CA:FALSE', 'keyUsage=critical,digitalSignature',
      'extendedKeyUsage=serverAuth', 'subjectAltName=IP:' + ip, '',
    ].join('\n'));
    openssl('x509 -req -in leaf.csr -CA root.pem -CAkey encrypted.pem -passin stdin -set_serial 2 -sha256 -days 1 -extfile extensions.txt -out cert.pem', root);
  } finally {
    root.fill(0);
    require('node:fs').unlinkSync(join(cwd, 'encrypted.pem'));
  }
  console.log(openssl('verify -verify_ip ' + ip + ' -purpose sslserver -CAfile root.pem cert.pem').toString());
  console.log(openssl('x509 -in root.pem -noout -subject -fingerprint -sha256').toString());
}
