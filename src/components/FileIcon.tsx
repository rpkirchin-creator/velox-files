import {
  Archive,
  File,
  FileCode2,
  FileCog,
  FileImage,
  FileSpreadsheet,
  FileText,
  FileVideo,
  Folder,
  FolderOpen,
  HardDrive,
  Lock,
  Package,
  Terminal,
} from 'lucide-react';

interface FileIconProps {
  type: 'dir' | 'file';
  ext?: string;
  name?: string;
  expanded?: boolean;
  className?: string;
}

export function FileIcon({ type, ext = '', name = '', expanded = false, className = 'w-4 h-4 shrink-0' }: FileIconProps) {
  if (type === 'dir') {
    if (name === '/' || name === 'nvme-work') {
      return <HardDrive className={`${className} text-slate-600`} />;
    }
    return expanded ? (
      <FolderOpen className={`${className} text-[#D94616]`} />
    ) : (
      <Folder className={`${className} text-[#E95420] fill-[#E95420]/15`} />
    );
  }

  const lowerExt = ext.toLowerCase();
  if (lowerExt === 'klock' || lowerExt === 'gpg' || lowerExt === 'enc') {
    return <Lock className={`${className} text-[#C2410C]`} />;
  }
  if (lowerExt === 'deb') {
    return <Package className={`${className} text-[#C2410C]`} />;
  }
  if (lowerExt === 'zip' || lowerExt === 'gz' || lowerExt === 'tar' || lowerExt === 'tgz' || lowerExt === 'xz') {
    return <Archive className={`${className} text-amber-600`} />;
  }
  if (lowerExt === 'sh' || lowerExt === 'desktop' || name.toLowerCase().includes('kryptlock')) {
    return <Terminal className={`${className} text-emerald-700`} />;
  }
  if (['py', 'ts', 'tsx', 'js', 'rs', 'c', 'h', 'diff', 'toml', 'yaml', 'yml', 'json'].includes(lowerExt)) {
    return <FileCode2 className={`${className} text-sky-700`} />;
  }
  if (
    ['conf', 'rules', 'sources', 'service', 'log'].includes(lowerExt) ||
    name === 'fstab' ||
    name === 'os-release' ||
    name === 'Makefile' ||
    name === 'Caddyfile'
  ) {
    return <FileCog className={`${className} text-slate-600`} />;
  }
  if (lowerExt === 'csv') {
    return <FileSpreadsheet className={`${className} text-emerald-600`} />;
  }
  if (['png', 'jpg', 'jpeg', 'svg', 'webp'].includes(lowerExt)) {
    return <FileImage className={`${className} text-indigo-600`} />;
  }
  if (['mkv', 'mp4', 'webm'].includes(lowerExt)) {
    return <FileVideo className={`${className} text-rose-600`} />;
  }
  if (['md', 'txt', 'pdf'].includes(lowerExt)) {
    return <FileText className={`${className} text-slate-600`} />;
  }

  return <File className={`${className} text-slate-500`} />;
}
