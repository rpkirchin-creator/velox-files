import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import express from 'express';
import { createServer as createViteServer } from 'vite';
import {
  generateDebianPackageFiles,
  sanitizePackageName,
  sanitizeVersion,
} from './src/deb/debTemplates.ts';
import { DEFAULT_DEB_CONFIG, type DebBuildConfig, type DebInspectResponse } from './src/types/deb.ts';

const execFileAsync = promisify(execFile);

function parseConfig(input: Partial<DebBuildConfig> | undefined): DebBuildConfig {
  const raw = input ?? {};
  const arch =
    raw.architecture === 'all' || raw.architecture === 'arm64' || raw.architecture === 'amd64'
      ? raw.architecture
      : DEFAULT_DEB_CONFIG.architecture;
  return {
    packageName: sanitizePackageName(typeof raw.packageName === 'string' ? raw.packageName : DEFAULT_DEB_CONFIG.packageName),
    version: sanitizeVersion(typeof raw.version === 'string' ? raw.version : DEFAULT_DEB_CONFIG.version),
    architecture: arch,
    maintainer:
      typeof raw.maintainer === 'string' && raw.maintainer.trim().length > 0
        ? raw.maintainer.trim().slice(0, 120)
        : DEFAULT_DEB_CONFIG.maintainer,
    description:
      typeof raw.description === 'string' && raw.description.trim().length > 0
        ? raw.description.trim().slice(0, 160)
        : DEFAULT_DEB_CONFIG.description,
    enableTrigramDaemon:
      typeof raw.enableTrigramDaemon === 'boolean' ? raw.enableTrigramDaemon : DEFAULT_DEB_CONFIG.enableTrigramDaemon,
    indexFileContent:
      typeof raw.indexFileContent === 'boolean' ? raw.indexFileContent : DEFAULT_DEB_CONFIG.indexFileContent,
    includeNautilusScripts:
      typeof raw.includeNautilusScripts === 'boolean'
        ? raw.includeNautilusScripts
        : DEFAULT_DEB_CONFIG.includeNautilusScripts,
    setDefaultFileManager:
      typeof raw.setDefaultFileManager === 'boolean' ? raw.setDefaultFileManager : DEFAULT_DEB_CONFIG.setDefaultFileManager,
    includeArchiveActions:
      typeof raw.includeArchiveActions === 'boolean' ? raw.includeArchiveActions : DEFAULT_DEB_CONFIG.includeArchiveActions,
    includeTerminalAction:
      typeof raw.includeTerminalAction === 'boolean' ? raw.includeTerminalAction : DEFAULT_DEB_CONFIG.includeTerminalAction,
    kryptLockCommand:
      typeof raw.kryptLockCommand === 'string' && raw.kryptLockCommand.trim().length > 0
        ? raw.kryptLockCommand.trim().slice(0, 180)
        : DEFAULT_DEB_CONFIG.kryptLockCommand,
  };
}

async function buildRealDebArchive(config: DebBuildConfig) {
  let kryptIconBase64: string | undefined;
  try {
    const iconBuf = await fs.readFile(path.resolve('public/krypt.png'));
    kryptIconBase64 = iconBuf.toString('base64');
    console.info(`[deb] Embedded krypt.png icon (${iconBuf.length} bytes)`);
  } catch {
    console.warn(
      '[deb] WARNING: public/krypt.png not found — deb will install without custom icon; ' +
      'the system default file manager icon will be used instead.'
    );
  }
  const files = generateDebianPackageFiles(config, kryptIconBase64);
  const workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'velox-deb-'));
  const stagingDir = path.join(workDir, 'pkgroot');
  const filename = `${config.packageName}_${config.version}_${config.architecture}.deb`;
  const outPath = path.join(workDir, filename);

  try {
    await fs.mkdir(stagingDir, { recursive: true });
    for (const file of files) {
      const targetPath = path.join(stagingDir, file.path);
      await fs.mkdir(path.dirname(targetPath), { recursive: true });
      if (file.encoding === 'base64') {
        await fs.writeFile(targetPath, Buffer.from(file.content, 'base64'));
      } else {
        await fs.writeFile(targetPath, file.content, { encoding: 'utf8' });
      }
      await fs.chmod(targetPath, parseInt(file.mode, 8));
    }

    await execFileAsync('dpkg-deb', ['--build', '--root-owner-group', stagingDir, outPath]);

    const [{ stdout: dpkgInfo }, { stdout: dpkgContents }, debBuffer] = await Promise.all([
      execFileAsync('dpkg-deb', ['--info', outPath]),
      execFileAsync('dpkg-deb', ['--contents', outPath]),
      fs.readFile(outPath),
    ]);

    const sha256 = crypto.createHash('sha256').update(debBuffer).digest('hex');

    return {
      filename,
      debBuffer,
      inspect: {
        filename,
        sizeBytes: debBuffer.byteLength,
        sha256,
        dpkgInfo: dpkgInfo.trim(),
        dpkgContents: dpkgContents.trim(),
        files,
      } satisfies DebInspectResponse,
    };
  } finally {
    await fs.rm(workDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

async function startServer() {
  const app = express();
  const port = Number(process.env.PORT || 3000);
  const isProd = process.env.NODE_ENV === 'production';

  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.post('/api/deb/inspect', async (req, res) => {
    try {
      const config = parseConfig(req.body);
      const result = await buildRealDebArchive(config);
      res.json(result.inspect);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to inspect .deb archive';
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/deb/download', async (req, res) => {
    try {
      const config = parseConfig(req.body);
      const result = await buildRealDebArchive(config);
      res.setHeader('Content-Type', 'application/vnd.debian.binary-package');
      res.setHeader('Content-Disposition', `attachment; filename="${result.filename}"`);
      res.setHeader('Content-Length', String(result.debBuffer.byteLength));
      res.send(result.debBuffer);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to build .deb package';
      res.status(500).json({ error: message });
    }
  });

  app.get('/api/deb/download', async (_req, res) => {
    try {
      const result = await buildRealDebArchive(DEFAULT_DEB_CONFIG);
      res.setHeader('Content-Type', 'application/vnd.debian.binary-package');
      res.setHeader('Content-Disposition', `attachment; filename="${result.filename}"`);
      res.setHeader('Content-Length', String(result.debBuffer.byteLength));
      res.send(result.debBuffer);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to build .deb package';
      res.status(500).json({ error: message });
    }
  });

  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`Velox Files server listening on http://0.0.0.0:${port}`);
  });
}

startServer();
