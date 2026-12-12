'use strict';
// electron-builder lists the NSIS installer in latest.yml, but omits the portable executable.
// Publish its checksum alongside the release without changing older clients' installer metadata.
const fs = require('node:fs');
const crypto = require('node:crypto');
const path = require('node:path');
const { version } = require('./package.json');

async function writeChecksum(directory) {
  const file = path.resolve(directory, `Xenon-${version}-portable.exe`);
  const hash = crypto.createHash('sha512');
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  await fs.promises.writeFile(file + '.sha512', hash.digest('base64') + '\n');
}

if (require.main === module) writeChecksum(process.argv[2] || path.join(__dirname, 'dist')).catch(err => {
  console.error(err.message);
  process.exitCode = 1;
});
module.exports = writeChecksum;
