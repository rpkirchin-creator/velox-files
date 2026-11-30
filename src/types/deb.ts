export type DebArchitecture = 'amd64' | 'arm64' | 'all';

export interface DebBuildConfig {
  packageName: string;
  version: string;
  architecture: DebArchitecture;
  maintainer: string;
  description: string;
  enableTrigramDaemon: boolean;
  indexFileContent: boolean;
  includeNautilusScripts: boolean;
  setDefaultFileManager: boolean;
  includeArchiveActions: boolean;
  includeTerminalAction: boolean;
  kryptLockCommand: string;
}

export interface DebVirtualFile {
  path: string;
  mode: string;
  sizeBytes: number;
  content: string;
  encoding?: 'utf8' | 'base64';
  summary: string;
}

export interface DebInspectResponse {
  filename: string;
  sizeBytes: number;
  sha256: string;
  dpkgInfo: string;
  dpkgContents: string;
  files: DebVirtualFile[];
}

export const DEFAULT_DEB_CONFIG: DebBuildConfig = {
  packageName: 'velox-files',
  version: '1.5.0',
  architecture: 'amd64',
  maintainer: 'Bernie <bernie@veloxfiles.org>',
  description: 'High-efficiency GTK4 file manager with virtualized tree, Nautilus Scripts, and trigram search',
  enableTrigramDaemon: true,
  indexFileContent: true,
  includeNautilusScripts: true,
  setDefaultFileManager: true,
  includeArchiveActions: true,
  includeTerminalAction: true,
  kryptLockCommand: '/usr/bin/kryptlock',
};
