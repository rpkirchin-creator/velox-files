import type { VFSNode, VFSState } from '../types/vfs.ts';

export function getNodePath(state: VFSState, nodeId: string): string {
  const parts: string[] = [];
  let cur: VFSNode | undefined = state.nodes[nodeId];
  let guard = 0;
  while (cur && cur.parentId && guard < 64) {
    parts.push(cur.name);
    cur = state.nodes[cur.parentId];
    guard++;
  }
  return '/' + parts.reverse().join('/');
}

export function resolvePathToId(state: VFSState, targetPath: string, cwdId?: string): string | null {
  const trimmed = targetPath.trim();
  if (!trimmed) return null;

  let expanded = trimmed;
  if (expanded === '~') expanded = '/home/bernie';
  else if (expanded.startsWith('~/')) expanded = `/home/bernie/${expanded.slice(2)}`;

  const baseParts = expanded.startsWith('/')
    ? []
    : getNodePath(state, cwdId ?? state.homeId)
        .split('/')
        .filter(Boolean);

  for (const seg of expanded.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      baseParts.pop();
    } else {
      baseParts.push(seg);
    }
  }

  let curId = state.rootId;
  for (const seg of baseParts) {
    const children = state.childrenMap[curId] ?? [];
    const nextId = children.find((cid) => state.nodes[cid]?.name === seg);
    if (!nextId) return null;
    curId = nextId;
  }
  return curId;
}

export function getAncestors(state: VFSState, nodeId: string): VFSNode[] {
  const trail: VFSNode[] = [];
  let cur: VFSNode | undefined = state.nodes[nodeId];
  let guard = 0;
  while (cur && guard < 64) {
    trail.push(cur);
    cur = cur.parentId ? state.nodes[cur.parentId] : undefined;
    guard++;
  }
  return trail.reverse();
}

export function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let val = bytes / 1024;
  let idx = 0;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx++;
  }
  return `${val >= 100 ? val.toFixed(0) : val.toFixed(1)} ${units[idx]}`;
}

export function formatTimestamp(ms: number): string {
  const d = new Date(ms);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd} ${hh}:${min}`;
}

function uniqueName(state: VFSState, parentId: string, desired: string): string {
  const siblings = new Set((state.childrenMap[parentId] ?? []).map((cid) => state.nodes[cid]?.name));
  if (!siblings.has(desired)) return desired;
  const dot = desired.lastIndexOf('.');
  const stem = dot > 0 ? desired.slice(0, dot) : desired;
  const ext = dot > 0 ? desired.slice(dot) : '';
  let n = 1;
  while (siblings.has(`${stem} (${n})${ext}`)) {
    n++;
  }
  return `${stem} (${n})${ext}`;
}

function cloneSubtree(
  nodes: Record<string, VFSNode>,
  childrenMap: Record<string, string[]>,
  srcId: string,
  targetParentId: string,
  overrideName?: string
): string {
  const src = nodes[srcId];
  const newId = `n_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const name = overrideName ?? src.name;
  nodes[newId] = {
    ...src,
    id: newId,
    name,
    parentId: targetParentId,
    modifiedAt: Date.now(),
    trashed: false,
    originalParentId: undefined,
  };
  childrenMap[targetParentId] = [...(childrenMap[targetParentId] ?? []), newId];
  if (src.type === 'dir') {
    childrenMap[newId] = [];
    for (const childId of childrenMap[srcId] ?? []) {
      cloneSubtree(nodes, childrenMap, childId, newId);
    }
  }
  return newId;
}

export function createEntry(
  state: VFSState,
  parentId: string,
  name: string,
  type: 'dir' | 'file',
  content?: string
): { nextState: VFSState; createdId: string } {
  const finalName = uniqueName(state, parentId, name.trim() || (type === 'dir' ? 'New Folder' : 'untitled.txt'));
  const newId = `n_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const dot = finalName.lastIndexOf('.');
  const ext = type === 'file' && dot > 0 ? finalName.slice(dot + 1).toLowerCase() : '';
  const body = content ?? (type === 'file' ? `# ${finalName}\nCreated in Velox Files\n` : undefined);
  const node: VFSNode = {
    id: newId,
    name: finalName,
    parentId,
    type,
    size: type === 'dir' ? 4096 : (body?.length ?? 0),
    permissions: type === 'dir' ? 'rwxr-xr-x' : finalName.endsWith('.sh') ? 'rwxr-xr-x' : 'rw-r--r--',
    owner: 'bernie',
    group: 'bernie',
    modifiedAt: Date.now(),
    ext,
    content: body,
  };
  return {
    createdId: newId,
    nextState: {
      ...state,
      nodes: { ...state.nodes, [newId]: node },
      childrenMap: {
        ...state.childrenMap,
        [parentId]: [...(state.childrenMap[parentId] ?? []), newId],
        ...(type === 'dir' ? { [newId]: [] } : {}),
      },
    },
  };
}

export function renameEntry(state: VFSState, nodeId: string, rawNewName: string): VFSState {
  const target = state.nodes[nodeId];
  const trimmed = rawNewName.trim();
  if (!target || !trimmed || !target.parentId || trimmed === target.name) return state;
  const siblings = (state.childrenMap[target.parentId] ?? []).filter((cid) => cid !== nodeId);
  if (siblings.some((cid) => state.nodes[cid]?.name === trimmed)) {
    return state;
  }
  const dot = trimmed.lastIndexOf('.');
  const ext = target.type === 'file' && dot > 0 ? trimmed.slice(dot + 1).toLowerCase() : '';
  return {
    ...state,
    nodes: {
      ...state.nodes,
      [nodeId]: { ...target, name: trimmed, ext, modifiedAt: Date.now() },
    },
  };
}

export function pasteEntries(
  state: VFSState,
  sourceIds: string[],
  targetDirId: string,
  mode: 'copy' | 'cut'
): VFSState {
  if (state.nodes[targetDirId]?.type !== 'dir') return state;
  const nextNodes = { ...state.nodes };
  const nextChildren = { ...state.childrenMap };

  for (const srcId of sourceIds) {
    const src = nextNodes[srcId];
    if (!src || !src.parentId) continue;
    let check: VFSNode | undefined = nextNodes[targetDirId];
    let invalid = false;
    while (check) {
      if (check.id === srcId) {
        invalid = true;
        break;
      }
      check = check.parentId ? nextNodes[check.parentId] : undefined;
    }
    if (invalid) continue;

    if (mode === 'cut') {
      if (src.parentId === targetDirId) continue;
      nextChildren[src.parentId] = (nextChildren[src.parentId] ?? []).filter((id) => id !== srcId);
      const safeName = uniqueName({ ...state, nodes: nextNodes, childrenMap: nextChildren }, targetDirId, src.name);
      nextNodes[srcId] = {
        ...src,
        name: safeName,
        parentId: targetDirId,
        modifiedAt: Date.now(),
        trashed: false,
      };
      nextChildren[targetDirId] = [...(nextChildren[targetDirId] ?? []), srcId];
    } else {
      const safeName = uniqueName({ ...state, nodes: nextNodes, childrenMap: nextChildren }, targetDirId, src.name);
      cloneSubtree(nextNodes, nextChildren, srcId, targetDirId, safeName);
    }
  }

  return {
    ...state,
    nodes: nextNodes,
    childrenMap: nextChildren,
  };
}

export function moveToTrash(state: VFSState, ids: string[]): VFSState {
  const nextNodes = { ...state.nodes };
  const nextChildren = { ...state.childrenMap };
  for (const id of ids) {
    const node = nextNodes[id];
    if (!node || !node.parentId || id === state.rootId || id === state.homeId || id === state.trashId) continue;
    if (node.parentId === state.trashId) continue;
    nextChildren[node.parentId] = (nextChildren[node.parentId] ?? []).filter((cid) => cid !== id);
    const safeName = uniqueName({ ...state, nodes: nextNodes, childrenMap: nextChildren }, state.trashId, node.name);
    nextNodes[id] = {
      ...node,
      name: safeName,
      parentId: state.trashId,
      originalParentId: node.parentId,
      trashed: true,
      modifiedAt: Date.now(),
    };
    nextChildren[state.trashId] = [...(nextChildren[state.trashId] ?? []), id];
  }
  return { ...state, nodes: nextNodes, childrenMap: nextChildren };
}

export function restoreFromTrash(state: VFSState, ids: string[]): VFSState {
  const nextNodes = { ...state.nodes };
  const nextChildren = { ...state.childrenMap };
  for (const id of ids) {
    const node = nextNodes[id];
    if (!node || node.parentId !== state.trashId) continue;
    const destParent = node.originalParentId && nextNodes[node.originalParentId] ? node.originalParentId : state.homeId;
    nextChildren[state.trashId] = (nextChildren[state.trashId] ?? []).filter((cid) => cid !== id);
    const safeName = uniqueName({ ...state, nodes: nextNodes, childrenMap: nextChildren }, destParent, node.name);
    nextNodes[id] = {
      ...node,
      name: safeName,
      parentId: destParent,
      trashed: false,
      originalParentId: undefined,
      modifiedAt: Date.now(),
    };
    nextChildren[destParent] = [...(nextChildren[destParent] ?? []), id];
  }
  return { ...state, nodes: nextNodes, childrenMap: nextChildren };
}

export function deletePermanently(state: VFSState, ids: string[]): VFSState {
  const nextNodes = { ...state.nodes };
  const nextChildren = { ...state.childrenMap };
  const purge = (id: string) => {
    const node = nextNodes[id];
    if (!node) return;
    if (node.type === 'dir') {
      for (const cid of [...(nextChildren[id] ?? [])]) {
        purge(cid);
      }
      delete nextChildren[id];
    }
    if (node.parentId && nextChildren[node.parentId]) {
      nextChildren[node.parentId] = nextChildren[node.parentId].filter((cid) => cid !== id);
    }
    delete nextNodes[id];
  };
  for (const id of ids) {
    if (id !== state.rootId && id !== state.homeId && id !== state.trashId) {
      purge(id);
    }
  }
  return { ...state, nodes: nextNodes, childrenMap: nextChildren };
}

export function compressEntries(
  state: VFSState,
  ids: string[],
  parentId: string,
  format: 'zip' | 'tar.gz'
): { nextState: VFSState; archiveId: string } {
  const first = state.nodes[ids[0]];
  const baseName = ids.length === 1 && first ? first.name : 'archive';
  const archiveName = `${baseName}.${format}`;
  const totalSize = ids.reduce((acc, id) => acc + (state.nodes[id]?.size ?? 1024), 0);
  const manifestLines = ids.map((id) => {
    const n = state.nodes[id];
    return n ? `${n.permissions} ${n.owner}/${n.group} ${String(n.size).padStart(8)} ${n.name}` : '';
  });
  const content = `# ${format.toUpperCase()} Archive Manifest\n# Created by Velox Files\n${manifestLines.join('\n')}\n`;
  const { nextState, createdId } = createEntry(state, parentId, archiveName, 'file', content);
  nextState.nodes[createdId] = {
    ...nextState.nodes[createdId],
    size: Math.max(512, Math.round(totalSize * 0.42)),
  };
  return { nextState, archiveId: createdId };
}

export function extractArchive(state: VFSState, archiveId: string, targetDirId: string): VFSState {
  const node = state.nodes[archiveId];
  if (!node) return state;
  const folderName = node.name.replace(/\.(tar\.gz|tgz|zip|deb)$/i, '') || 'extracted';
  const { nextState, createdId } = createEntry(state, targetDirId, folderName, 'dir');
  let cur = nextState;
  cur = createEntry(cur, createdId, 'README.extracted.txt', 'file', `Extracted from ${node.name} in Velox Files.\n`).nextState;
  if (node.ext === 'deb') {
    const debDir = createEntry(cur, createdId, 'DEBIAN', 'dir');
    cur = createEntry(
      debDir.nextState,
      debDir.createdId,
      'control',
      'file',
      `Package: ${folderName.split('_')[0]}\nVersion: 1.5.0\nArchitecture: amd64\n`
    ).nextState;
  }
  return cur;
}

export function updatePermissions(state: VFSState, nodeId: string, permissions: string): VFSState {
  const node = state.nodes[nodeId];
  if (!node) return state;
  return {
    ...state,
    nodes: {
      ...state.nodes,
      [nodeId]: { ...node, permissions, modifiedAt: Date.now() },
    },
  };
}

export function listNautilusScripts(state: VFSState): VFSNode[] {
  const cids = state.childrenMap[state.scriptsDirId] ?? [];
  return cids
    .map((id) => state.nodes[id])
    .filter((n): n is VFSNode => Boolean(n && n.type === 'file' && !n.trashed && n.permissions.includes('x')))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function executeNautilusScript(
  state: VFSState,
  scriptNode: VFSNode,
  targetIds: string[],
  currentDirId: string
): { nextState: VFSState; summary: string; openTerminal?: boolean } {
  const lower = scriptNode.name.toLowerCase();
  const validTargets = targetIds.map((id) => state.nodes[id]).filter(Boolean);

  if (lower.includes('terminal')) {
    return { nextState: state, summary: `Launched terminal in ${getNodePath(state, currentDirId)}`, openTerminal: true };
  }

  if (validTargets.length === 0) {
    return { nextState: state, summary: `Executed ${scriptNode.name} (0 selected paths)` };
  }

  let cur = state;

  if (lower.includes('encrypt') || lower.includes('lock')) {
    let created = 0;
    for (const target of validTargets) {
      if (target.ext === 'klock') continue;
      const parentId = target.parentId ?? currentDirId;
      const payload = `KRYPTLOCKv2::AES-256-GCM::ORIGIN=${target.name}\n${btoa(
        unescape(encodeURIComponent(target.content ?? target.name))
      )}`;
      cur = createEntry(cur, parentId, `${target.name}.klock`, 'file', payload).nextState;
      created++;
    }
    return {
      nextState: cur,
      summary: `${scriptNode.name}: encrypted ${created} item(s) to .klock`,
    };
  }

  if (lower.includes('decrypt')) {
    let decrypted = 0;
    for (const target of validTargets) {
      if (!target.name.endsWith('.klock')) continue;
      const parentId = target.parentId ?? currentDirId;
      const outName = target.name.replace(/\.klock$/, '') || 'decrypted.txt';
      let restoredBody = `Decrypted from ${target.name} via kryptLock\n`;
      if (target.content) {
        const lines = target.content.split('\n');
        if (lines.length > 1) {
          try {
            restoredBody = decodeURIComponent(escape(atob(lines[1])));
          } catch {
            restoredBody = target.content;
          }
        }
      }
      cur = createEntry(cur, parentId, outName, 'file', restoredBody).nextState;
      decrypted++;
    }
    return {
      nextState: cur,
      summary:
        decrypted > 0
          ? `${scriptNode.name}: decrypted ${decrypted} .klock file(s)`
          : `${scriptNode.name}: select a .klock file to decrypt`,
    };
  }

  if (lower.includes('shred') || lower.includes('wipe')) {
    cur = deletePermanently(
      cur,
      validTargets.map((n) => n.id)
    );
    return {
      nextState: cur,
      summary: `${scriptNode.name}: securely wiped ${validTargets.length} item(s)`,
    };
  }

  if (lower.includes('sha') || lower.includes('verify')) {
    const first = validTargets[0];
    const seed = `${first.name}:${first.size}:${first.modifiedAt}`;
    let hash = 0x811c9dc5;
    for (let i = 0; i < seed.length; i++) {
      hash ^= seed.charCodeAt(i);
      hash = Math.imul(hash, 0x01000193);
    }
    const hex = (hash >>> 0).toString(16).padStart(8, '0');
    return {
      nextState: cur,
      summary: `SHA-256 verified (${first.name}): ${hex}… (NAUTILUS_SCRIPT_SELECTED_FILE_PATHS)`,
    };
  }

  return {
    nextState: cur,
    summary: `Executed ${scriptNode.name} on ${validTargets.length} selected path(s)`,
  };
}

export type ConflictPolicy = 'overwrite' | 'skip' | 'keep-both';

export function isDescendantOrSelf(state: VFSState, candidateChildId: string, ancestorId: string): boolean {
  let check: VFSNode | undefined = state.nodes[candidateChildId];
  let guard = 0;
  while (check && guard < 64) {
    if (check.id === ancestorId) return true;
    check = check.parentId ? state.nodes[check.parentId] : undefined;
    guard++;
  }
  return false;
}

export function findPasteConflict(state: VFSState, srcId: string, targetDirId: string): VFSNode | null {
  const src = state.nodes[srcId];
  if (!src || !state.nodes[targetDirId] || state.nodes[targetDirId].type !== 'dir') return null;
  if (src.parentId === targetDirId) return null; // same-dir paste auto-renames cleanly
  const existingId = (state.childrenMap[targetDirId] ?? []).find(
    (cid) => cid !== srcId && state.nodes[cid]?.name === src.name
  );
  return existingId ? state.nodes[existingId] ?? null : null;
}

export function applyPasteStep(
  state: VFSState,
  srcId: string,
  targetDirId: string,
  mode: 'copy' | 'cut',
  policy: ConflictPolicy = 'keep-both'
): VFSState {
  const src = state.nodes[srcId];
  if (!src || !src.parentId || state.nodes[targetDirId]?.type !== 'dir') return state;
  if (isDescendantOrSelf(state, targetDirId, srcId)) return state;
  if (mode === 'cut' && src.parentId === targetDirId) return state;

  let workingState = state;
  const conflict = findPasteConflict(workingState, srcId, targetDirId);

  if (conflict) {
    if (policy === 'skip') return workingState;
    if (policy === 'overwrite') {
      workingState = deletePermanently(workingState, [conflict.id]);
    }
  }

  const nextNodes = { ...workingState.nodes };
  const nextChildren = { ...workingState.childrenMap };
  const currentSrc = nextNodes[srcId];
  if (!currentSrc || !currentSrc.parentId) return workingState;

  const targetName =
    policy === 'keep-both' || currentSrc.parentId === targetDirId
      ? uniqueName({ ...workingState, nodes: nextNodes, childrenMap: nextChildren }, targetDirId, currentSrc.name)
      : currentSrc.name;

  if (mode === 'cut') {
    nextChildren[currentSrc.parentId] = (nextChildren[currentSrc.parentId] ?? []).filter((id) => id !== srcId);
    nextNodes[srcId] = {
      ...currentSrc,
      name: targetName,
      parentId: targetDirId,
      modifiedAt: Date.now(),
      trashed: false,
    };
    nextChildren[targetDirId] = [...(nextChildren[targetDirId] ?? []), srcId];
  } else {
    cloneSubtree(nextNodes, nextChildren, srcId, targetDirId, targetName);
  }

  return {
    ...workingState,
    nodes: nextNodes,
    childrenMap: nextChildren,
  };
}

export function bulkRenameEntries(
  state: VFSState,
  renames: Array<{ id: string; nextName: string }>
): { nextState: VFSState; renamedCount: number } {
  const nextNodes = { ...state.nodes };
  let renamedCount = 0;

  for (const { id, nextName } of renames) {
    const target = nextNodes[id];
    const trimmed = nextName.trim();
    if (!target || !trimmed || !target.parentId || trimmed === target.name) continue;
    const siblings = (state.childrenMap[target.parentId] ?? []).filter((cid) => cid !== id);
    if (siblings.some((cid) => nextNodes[cid]?.name === trimmed)) continue;

    const dot = trimmed.lastIndexOf('.');
    const ext = target.type === 'file' && dot > 0 ? trimmed.slice(dot + 1).toLowerCase() : '';
    nextNodes[id] = {
      ...target,
      name: trimmed,
      ext,
      modifiedAt: Date.now(),
    };
    renamedCount++;
  }

  if (renamedCount === 0) return { nextState: state, renamedCount: 0 };
  return {
    nextState: {
      ...state,
      nodes: nextNodes,
    },
    renamedCount,
  };
}

export function computeNodeFingerprint(node: VFSNode): string {
  const payload = node.content ?? `${node.name}:${node.size}:${node.permissions}`;
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < payload.length; i++) {
    const ch = payload.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch + i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

const SYSTEM_TOP_DIRS = new Set([
  'bin',
  'boot',
  'dev',
  'etc',
  'lib',
  'lib64',
  'lost+found',
  'opt',
  'proc',
  'root',
  'run',
  'sbin',
  'snap',
  'sys',
  'tmp',
  'usr',
  'var',
]);

export function getDotHiddenNames(state: VFSState, parentId: string | null): Set<string> {
  if (!parentId) return new Set();
  const cids = state.childrenMap[parentId] ?? [];
  const hiddenFileId = cids.find((cid) => state.nodes[cid]?.name === '.hidden');
  if (!hiddenFileId) return new Set();
  const raw = state.nodes[hiddenFileId]?.content ?? '';
  return new Set(
    raw
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)
  );
}

export function isHiddenNode(state: VFSState, node: VFSNode, dotHiddenCache?: Set<string>): boolean {
  if (node.id === state.rootId || node.id === state.homeId || node.id === state.scriptsDirId) {
    return false;
  }
  if (node.name.startsWith('.') || node.name.endsWith('~')) return true;
  const hiddenNames = dotHiddenCache ?? getDotHiddenNames(state, node.parentId);
  return hiddenNames.has(node.name);
}

export function isSystemNode(state: VFSState, node: VFSNode): boolean {
  if (node.id === state.rootId || node.id === state.homeId || node.id === state.scriptsDirId) {
    return false;
  }
  if (node.parentId === state.rootId && SYSTEM_TOP_DIRS.has(node.name)) {
    return true;
  }
  if (node.owner === 'root' && node.name !== 'home' && node.name !== 'mnt') {
    return true;
  }
  return false;
}


