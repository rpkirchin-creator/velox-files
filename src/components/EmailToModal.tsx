import { useState } from 'react';
import { Mail, Send, X } from 'lucide-react';
import type { VFSNode } from '../types/vfs.ts';
import { formatBytes } from '../vfs/vfsOps.ts';
import { FileIcon } from './FileIcon.tsx';

interface EmailToModalProps {
  nodes: VFSNode[];
  paths: string[];
  onClose: () => void;
  onSent: (recipient: string, count: number) => void;
}

export function EmailToModal({ nodes, paths, onClose, onSent }: EmailToModalProps) {
  const [recipient, setRecipient] = useState('rpkirchin@gmail.com');
  const [subject, setSubject] = useState(
    nodes.length === 1 ? `Shared file: ${nodes[0].name}` : `Shared ${nodes.length} files from Velox Files`
  );
  const [body, setBody] = useState(
    `Attached from /home/bernie:\n${paths.map((p, i) => `- ${p} (${formatBytes(nodes[i]?.size ?? 0)})`).join('\n')}`
  );

  if (nodes.length === 0) return null;

  const mailtoHref = `mailto:${encodeURIComponent(recipient.trim())}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/45 flex items-center justify-center p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-xl w-full max-w-lg overflow-hidden">
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <Mail className="w-4 h-4 text-[#C2410C] dark:text-orange-400" />
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">Email To</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close email dialog"
            className="p-1.5 rounded-md text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!recipient.trim()) return;
            onSent(recipient.trim(), nodes.length);
            onClose();
          }}
          className="p-5 space-y-4 text-sm"
        >
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1" htmlFor="email-to-input">
              Recipient (To:)
            </label>
            <input
              id="email-to-input"
              type="email"
              required
              value={recipient}
              onChange={(e) => setRecipient(e.target.value)}
              placeholder="name@example.com"
              className="w-full px-3 py-1.5 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#E95420]"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1" htmlFor="email-subject-input">
              Subject
            </label>
            <input
              id="email-subject-input"
              type="text"
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              className="w-full px-3 py-1.5 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#E95420]"
            />
          </div>

          <div>
            <div className="text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              Attachments ({nodes.length})
            </div>
            <div className="max-h-28 overflow-y-auto velox-scroll border border-slate-200 dark:border-slate-800 rounded-md divide-y divide-slate-100 dark:divide-slate-800 bg-slate-50 dark:bg-slate-950">
              {nodes.map((node, idx) => (
                <div key={node.id} className="flex items-center justify-between px-3 py-1.5 text-xs">
                  <div className="flex items-center gap-2 min-w-0">
                    <FileIcon type={node.type} ext={node.ext} name={node.name} className="w-3.5 h-3.5 shrink-0" />
                    <span className="font-mono text-slate-800 dark:text-slate-200 truncate">{paths[idx]}</span>
                  </div>
                  <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400 shrink-0 ml-2">
                    {node.type === 'dir' ? 'dir' : formatBytes(node.size)}
                  </span>
                </div>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1" htmlFor="email-body-input">
              Message
            </label>
            <textarea
              id="email-body-input"
              rows={4}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              className="w-full px-3 py-2 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#E95420]"
            />
          </div>

          <div className="flex items-center justify-between pt-2 border-t border-slate-200 dark:border-slate-800">
            <a
              href={mailtoHref}
              className="text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white underline"
            >
              Open System Mail App (xdg-email)
            </a>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-3 py-1.5 text-xs font-medium border border-slate-200 dark:border-slate-700 rounded-md text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold bg-[#C2410C] text-white rounded-md hover:bg-[#9A3412]"
              >
                <Send className="w-3.5 h-3.5" />
                <span>Send Email</span>
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
