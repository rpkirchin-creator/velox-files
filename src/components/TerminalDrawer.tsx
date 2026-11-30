import { useEffect, useRef, useState } from 'react';
import { Terminal as TerminalIcon, X } from 'lucide-react';
import type { VFSState } from '../types/vfs.ts';
import {
  createEntry,
  formatBytes,
  getNodePath,
  moveToTrash,
  resolvePathToId,
} from '../vfs/vfsOps.ts';

interface TerminalDrawerProps {
  open: boolean;
  cwdId: string;
  vfs: VFSState;
  onUpdateVfs: (next: VFSState) => void;
  onNavigateDir: (dirId: string) => void;
  onClose: () => void;
}

interface TermLine {
  id: number;
  kind: 'cmd' | 'out' | 'err';
  text: string;
}

export function TerminalDrawer({
  open,
  cwdId,
  vfs,
  onUpdateVfs,
  onNavigateDir,
  onClose,
}: TerminalDrawerProps) {
  const [input, setInput] = useState('');
  const [lines, setLines] = useState<TermLine[]>([
    {
      id: 1,
      kind: 'out',
      text: 'Ubuntu 24.04 LTS · Velox Integrated Shell (type "help" for supported VFS commands)',
    },
  ]);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      inputRef.current?.focus();
    }
  }, [open, cwdId]);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [lines]);

  if (!open) return null;

  const cwdPath = getNodePath(vfs, cwdId);

  const pushLines = (entries: Omit<TermLine, 'id'>[]) => {
    setLines((prev) => {
      let nextId = (prev[prev.length - 1]?.id ?? 0) + 1;
      return [...prev.slice(-120), ...entries.map((e) => ({ ...e, id: nextId++ }))];
    });
  };

  const runCommand = (raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed) return;
    const parts = trimmed.split(/\s+/);
    const cmd = parts[0];
    const arg = parts.slice(1).join(' ');

    const headerLine: Omit<TermLine, 'id'> = {
      kind: 'cmd',
      text: `bernie@workstation:${cwdPath}$ ${trimmed}`,
    };

    if (cmd === 'clear') {
      setLines([]);
      return;
    }

    if (cmd === 'help') {
      pushLines([
        headerLine,
        {
          kind: 'out',
          text: 'Commands: pwd, ls, cd <path>, tree, cat <file>, mkdir <name>, touch <name>, rm <name>, dpkg -I <file.deb>, clear',
        },
      ]);
      return;
    }

    if (cmd === 'pwd') {
      pushLines([headerLine, { kind: 'out', text: cwdPath }]);
      return;
    }

    if (cmd === 'ls') {
      const targetId = arg && !arg.startsWith('-') ? resolvePathToId(vfs, arg, cwdId) : cwdId;
      if (!targetId || vfs.nodes[targetId]?.type !== 'dir') {
        pushLines([headerLine, { kind: 'err', text: `ls: cannot access '${arg}': No such directory` }]);
        return;
      }
      const children = (vfs.childrenMap[targetId] ?? [])
        .map((id) => vfs.nodes[id])
        .filter(Boolean)
        .sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name) : a.type === 'dir' ? -1 : 1));
      const formatted = children
        .map((n) => `${n.type === 'dir' ? 'd' : '-'}${n.permissions}  ${n.owner.padEnd(7)} ${formatBytes(n.size).padStart(8)}  ${n.name}${n.type === 'dir' ? '/' : ''}`)
        .join('\n');
      pushLines([headerLine, { kind: 'out', text: formatted || '(empty directory)' }]);
      return;
    }

    if (cmd === 'cd') {
      const targetId = resolvePathToId(vfs, arg || '~', cwdId);
      if (!targetId || vfs.nodes[targetId]?.type !== 'dir') {
        pushLines([headerLine, { kind: 'err', text: `bash: cd: ${arg}: No such directory` }]);
        return;
      }
      onNavigateDir(targetId);
      pushLines([headerLine]);
      return;
    }

    if (cmd === 'tree') {
      const out: string[] = [cwdPath];
      const walk = (dirId: string, prefix: string, depth: number) => {
        if (depth > 2) return;
        const cids = (vfs.childrenMap[dirId] ?? []).slice(0, 12);
        cids.forEach((cid, idx) => {
          const node = vfs.nodes[cid];
          if (!node) return;
          const last = idx === cids.length - 1;
          out.push(`${prefix}${last ? '└── ' : '├── '}${node.name}`);
          if (node.type === 'dir') {
            walk(cid, `${prefix}${last ? '    ' : '│   '}`, depth + 1);
          }
        });
      };
      walk(cwdId, '', 0);
      pushLines([headerLine, { kind: 'out', text: out.join('\n') }]);
      return;
    }

    if (cmd === 'cat') {
      const targetId = resolvePathToId(vfs, arg, cwdId);
      const node = targetId ? vfs.nodes[targetId] : null;
      if (!node || node.type !== 'file') {
        pushLines([headerLine, { kind: 'err', text: `cat: ${arg}: No such file` }]);
        return;
      }
      pushLines([headerLine, { kind: 'out', text: node.content ?? `[Binary file: ${node.name}, ${formatBytes(node.size)}]` }]);
      return;
    }

    if (cmd === 'mkdir') {
      if (!arg) {
        pushLines([headerLine, { kind: 'err', text: 'mkdir: missing operand' }]);
        return;
      }
      const { nextState } = createEntry(vfs, cwdId, arg, 'dir');
      onUpdateVfs(nextState);
      pushLines([headerLine, { kind: 'out', text: `Created directory '${arg}'` }]);
      return;
    }

    if (cmd === 'touch') {
      if (!arg) {
        pushLines([headerLine, { kind: 'err', text: 'touch: missing file operand' }]);
        return;
      }
      const { nextState } = createEntry(vfs, cwdId, arg, 'file', '');
      onUpdateVfs(nextState);
      pushLines([headerLine, { kind: 'out', text: `Created file '${arg}'` }]);
      return;
    }

    if (cmd === 'rm') {
      const targetId = resolvePathToId(vfs, arg, cwdId);
      if (!targetId) {
        pushLines([headerLine, { kind: 'err', text: `rm: cannot remove '${arg}': No such file or directory` }]);
        return;
      }
      onUpdateVfs(moveToTrash(vfs, [targetId]));
      pushLines([headerLine, { kind: 'out', text: `Moved '${arg}' to Trash` }]);
      return;
    }

    if (cmd === 'dpkg') {
      pushLines([
        headerLine,
        {
          kind: 'out',
          text: ` new Debian package, version 2.0.\n Package: velox-files\n Version: 1.5.0\n Architecture: amd64\n Depends: python3 (>= 3.10), python3-gi, gir1.2-gtk-4.0, gir1.2-adw-1`,
        },
      ]);
      return;
    }

    pushLines([headerLine, { kind: 'err', text: `bash: ${cmd}: command not found (try "help")` }]);
  };

  return (
    <div className="border-t border-slate-200 bg-[#14171F] text-slate-200 flex flex-col h-56 shrink-0">
      <div className="flex items-center justify-between px-4 py-2 border-b border-slate-800 bg-[#1A1E29]">
        <div className="flex items-center gap-2 text-xs font-mono text-slate-300">
          <TerminalIcon className="w-3.5 h-3.5 text-[#E95420]" />
          <span>bernie@workstation:{cwdPath}</span>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close terminal"
          className="p-1 rounded text-slate-400 hover:text-white hover:bg-slate-700/60 transition-colors"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      <div ref={scrollRef} className="flex-1 overflow-y-auto px-4 py-2.5 font-mono text-xs space-y-1.5 velox-scroll">
        {lines.map((line) => (
          <pre
            key={line.id}
            className={`whitespace-pre-wrap break-all leading-relaxed ${
              line.kind === 'cmd'
                ? 'text-emerald-400'
                : line.kind === 'err'
                  ? 'text-rose-400'
                  : 'text-slate-300'
            }`}
          >
            {line.text}
          </pre>
        ))}
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          runCommand(input);
          setInput('');
        }}
        className="flex items-center gap-2 px-4 py-2 border-t border-slate-800 bg-[#10131A] font-mono text-xs"
      >
        <span className="text-[#E95420] shrink-0">{cwdPath}$</span>
        <input
          ref={inputRef}
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="ls, cd Projects, tree, cat README.md, mkdir test..."
          className="flex-1 bg-transparent text-slate-100 placeholder:text-slate-500 focus:outline-none"
        />
      </form>
    </div>
  );
}
