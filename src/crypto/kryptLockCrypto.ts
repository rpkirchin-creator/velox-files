export interface KryptLockProfile {
  binaryPath: string;
  encryptTemplate: string;
  decryptTemplate: string;
  useZenityPrompt: boolean;
  shredPasses: number;
}

export const KRYPTLOCK_PROFILE_KEY = 'velox-kryptlock-profile-v1';

export const DEFAULT_KRYPTLOCK_PROFILE: KryptLockProfile = {
  binaryPath: '/usr/bin/kryptlock',
  encryptTemplate: '{bin} encrypt --cipher aes-256-gcm --in "{file}" --out "{file}.klock"',
  decryptTemplate: '{bin} decrypt --in "{file}"',
  useZenityPrompt: true,
  shredPasses: 3,
};

export function loadKryptLockProfile(): KryptLockProfile {
  if (typeof window === 'undefined') return DEFAULT_KRYPTLOCK_PROFILE;
  try {
    const raw = window.localStorage.getItem(KRYPTLOCK_PROFILE_KEY);
    if (!raw) return DEFAULT_KRYPTLOCK_PROFILE;
    const parsed = JSON.parse(raw) as Partial<KryptLockProfile>;
    return {
      binaryPath: typeof parsed.binaryPath === 'string' && parsed.binaryPath.trim() ? parsed.binaryPath : DEFAULT_KRYPTLOCK_PROFILE.binaryPath,
      encryptTemplate: typeof parsed.encryptTemplate === 'string' && parsed.encryptTemplate.trim() ? parsed.encryptTemplate : DEFAULT_KRYPTLOCK_PROFILE.encryptTemplate,
      decryptTemplate: typeof parsed.decryptTemplate === 'string' && parsed.decryptTemplate.trim() ? parsed.decryptTemplate : DEFAULT_KRYPTLOCK_PROFILE.decryptTemplate,
      useZenityPrompt: typeof parsed.useZenityPrompt === 'boolean' ? parsed.useZenityPrompt : DEFAULT_KRYPTLOCK_PROFILE.useZenityPrompt,
      shredPasses: typeof parsed.shredPasses === 'number' && parsed.shredPasses >= 1 ? parsed.shredPasses : DEFAULT_KRYPTLOCK_PROFILE.shredPasses,
    };
  } catch {
    return DEFAULT_KRYPTLOCK_PROFILE;
  }
}

export function saveKryptLockProfile(profile: KryptLockProfile): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(KRYPTLOCK_PROFILE_KEY, JSON.stringify(profile));
  } catch {
    // Ignore quota errors
  }
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

export async function computeRealSha256(text: string): Promise<string> {
  const encoded = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest('SHA-256', encoded);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function deriveAesKey(passphrase: string, salt: Uint8Array, iterations: number, usages: KeyUsage[]): Promise<CryptoKey> {
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  return crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: salt as BufferSource,
      iterations,
      hash: 'SHA-256',
    },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    usages
  );
}

export async function encryptWithKryptLock(
  plaintext: string,
  passphrase: string,
  originName: string
): Promise<{ payload: string; sha256: string }> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const iterations = 210000;
  const sha256 = await computeRealSha256(plaintext);
  const key = await deriveAesKey(passphrase, salt, iterations, ['encrypt']);
  const encryptedBuf = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: iv as BufferSource },
    key,
    new TextEncoder().encode(plaintext)
  );
  const envelope = {
    format: 'KRYPTLOCKv3',
    cipher: 'AES-256-GCM',
    kdf: 'PBKDF2-SHA256',
    iterations,
    originName,
    sha256,
    salt: bytesToBase64(salt),
    iv: bytesToBase64(iv),
    ciphertext: bytesToBase64(new Uint8Array(encryptedBuf)),
  };
  return {
    payload: `KRYPTLOCKv3::AES-256-GCM\n${JSON.stringify(envelope, null, 2)}`,
    sha256,
  };
}

export async function decryptWithKryptLock(
  klockContent: string,
  passphrase: string
): Promise<{ plaintext: string; originName?: string; sha256?: string }> {
  if (klockContent.startsWith('KRYPTLOCKv3::AES-256-GCM\n')) {
    const jsonPart = klockContent.slice('KRYPTLOCKv3::AES-256-GCM\n'.length);
    const envelope = JSON.parse(jsonPart) as {
      iterations: number;
      originName?: string;
      sha256?: string;
      salt: string;
      iv: string;
      ciphertext: string;
    };
    const salt = base64ToBytes(envelope.salt);
    const iv = base64ToBytes(envelope.iv);
    const ciphertext = base64ToBytes(envelope.ciphertext);
    const key = await deriveAesKey(passphrase, salt, envelope.iterations || 210000, ['decrypt']);
    try {
      const decryptedBuf = await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: iv as BufferSource },
        key,
        ciphertext as BufferSource
      );
      return {
        plaintext: new TextDecoder().decode(decryptedBuf),
        originName: envelope.originName,
        sha256: envelope.sha256,
      };
    } catch {
      throw new Error('Incorrect passphrase or tampered .klock payload');
    }
  }

  // Backward compatibility with legacy v2 format
  if (klockContent.startsWith('KRYPTLOCKv2::')) {
    const lines = klockContent.split('\n');
    if (lines.length > 1) {
      try {
        return { plaintext: decodeURIComponent(escape(atob(lines[1]))) };
      } catch {
        return { plaintext: lines.slice(1).join('\n') };
      }
    }
  }

  throw new Error('Unrecognized .klock header format');
}

export function generateKryptLockScriptFiles(profile: KryptLockProfile): Array<{ name: string; content: string }> {
  const bin = profile.binaryPath.trim() || '/usr/bin/kryptlock';
  const passwordSnippet = profile.useZenityPrompt
    ? `PASS=$(zenity --password --title="kryptLock Passphrase" 2>/dev/null || true)\nif [ -n "$PASS" ]; then\n  export KRYPTLOCK_PASSPHRASE="$PASS"\nfi`
    : `# Terminal passphrase prompt`;

  const encryptScript = `#!/usr/bin/env bash
# Velox Files + kryptLock Encrypt Script
# Drop in ~/.local/share/nautilus/Scripts/ and chmod +x
set -euo pipefail
IFS=$'\\n'
${passwordSnippet}

for path in $NAUTILUS_SCRIPT_SELECTED_FILE_PATHS; do
  if [ -x "${bin}" ] || command -v "$(basename "${bin}")" >/dev/null 2>&1; then
    ${profile.encryptTemplate.replace(/\{bin\}/g, bin).replace(/\{file\}/g, '$path')}
  else
    # Fallback OpenSSL AES-256-CBC PBKDF2 when CLI binary is not yet on PATH
    openssl enc -aes-256-cbc -salt -pbkdf2 -iter 210000 -in "$path" -out "\${path}.klock" \${PASS:+-pass env:KRYPTLOCK_PASSPHRASE}
  fi
done
`;

  const decryptScript = `#!/usr/bin/env bash
# Velox Files + kryptLock Decrypt Script
# Drop in ~/.local/share/nautilus/Scripts/ and chmod +x
set -euo pipefail
IFS=$'\\n'
${passwordSnippet}

for path in $NAUTILUS_SCRIPT_SELECTED_FILE_PATHS; do
  if [ -x "${bin}" ] || command -v "$(basename "${bin}")" >/dev/null 2>&1; then
    ${profile.decryptTemplate.replace(/\{bin\}/g, bin).replace(/\{file\}/g, '$path')}
  else
    OUT="\${path%.klock}"
    openssl enc -d -aes-256-cbc -pbkdf2 -iter 210000 -in "$path" -out "$OUT" \${PASS:+-pass env:KRYPTLOCK_PASSPHRASE}
  fi
done
`;

  const shredScript = `#!/usr/bin/env bash
# Velox Files + kryptLock Secure Shred Script
set -euo pipefail
IFS=$'\\n'
for path in $NAUTILUS_SCRIPT_SELECTED_FILE_PATHS; do
  shred -uzn ${profile.shredPasses} "$path"
done
`;

  return [
    { name: 'kryptLock Encrypt (.klock)', content: encryptScript },
    { name: 'kryptLock Decrypt', content: decryptScript },
    { name: 'kryptLock Shred (Secure Wipe)', content: shredScript },
  ];
}
