// Made-up asar archives and Info.plist entries for tests, in the format @electron/asar writes (two Chromium pickles).

/** An asar archive with this file list as its header and no file contents (enough for the header hash). */
export function fakeAsar(header: unknown): Buffer {
  const text = Buffer.from(JSON.stringify(header), 'utf8');
  const padded = Buffer.concat([text, Buffer.alloc((4 - (text.length % 4)) % 4)]);
  const payload = Buffer.concat([u32(text.length), padded]);
  const headerPickle = Buffer.concat([u32(payload.length), payload]);
  return Buffer.concat([u32(4), u32(headerPickle.length), headerPickle]);
}

function u32(n: number): Buffer {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(n, 0);
  return b;
}

/** The ElectronAsarIntegrity entry as @electron/packager writes it into Info.plist. */
export function integrityPlist(hash: string, key = 'Resources/app.asar', algorithm = 'SHA256'): string {
  return `    <key>ElectronAsarIntegrity</key>
    <dict>
      <key>${key}</key>
      <dict>
        <key>algorithm</key>
        <string>${algorithm}</string>
        <key>hash</key>
        <string>${hash}</string>
      </dict>
    </dict>`;
}
