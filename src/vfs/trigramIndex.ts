import type {
  DateModifiedFilter,
  FileCategoryFilter,
  SearchHit,
  SearchQueryOptions,
  SearchResponse,
  SizeRangeFilter,
  VFSNode,
  VFSState,
} from '../types/vfs.ts';

interface IndexedNode {
  id: string;
  name: string;
  nameLower: string;
  path: string;
  pathLower: string;
  parentId: string | null;
  type: 'dir' | 'file';
  size: number;
  ext: string;
  modifiedAt: number;
  permissions: string;
  isHidden: boolean;
  isSystem: boolean;
  content?: string;
  contentLower?: string;
}

const SYSTEM_TOP_PATH_RE = /^\/(bin|boot|dev|etc|lib|lib64|lost\+found|opt|proc|root|run|sbin|snap|sys|tmp|usr|var)(\/|$)/;

const CODE_EXTS = new Set(['py', 'ts', 'tsx', 'js', 'rs', 'c', 'h', 'json', 'yaml', 'yml', 'toml', 'css', 'html']);
const DOC_EXTS = new Set(['md', 'txt', 'pdf', 'csv', 'log', 'conf', 'sources', 'desktop']);
const ARCHIVE_EXTS = new Set(['zip', 'gz', 'tar', 'tgz', 'xz', 'deb', 'iso']);
const SCRIPT_EXTS = new Set(['sh', 'bash']);

export class TrigramSearchIndex {
  private entries = new Map<string, IndexedNode>();
  private nameTrigrams = new Map<string, Set<string>>();
  private contentTrigrams = new Map<string, Set<string>>();
  private contentCount = 0;

  clear(): void {
    this.entries.clear();
    this.nameTrigrams.clear();
    this.contentTrigrams.clear();
    this.contentCount = 0;
  }

  rebuildFromState(state: VFSState): void {
    this.clear();

    const pathCache = new Map<string, string>();
    const resolvePath = (id: string): string => {
      const cached = pathCache.get(id);
      if (cached !== undefined) return cached;
      const node = state.nodes[id];
      if (!node) return '/';
      if (!node.parentId) {
        pathCache.set(id, '/');
        return '/';
      }
      const parentPath = resolvePath(node.parentId);
      const full = parentPath === '/' ? `/${node.name}` : `${parentPath}/${node.name}`;
      pathCache.set(id, full);
      return full;
    };

    for (const id of Object.keys(state.nodes)) {
      const node = state.nodes[id];
      if (node.id === state.rootId || node.trashed) continue;
      this.insertEntry(node, resolvePath(id));
    }
  }

  private insertEntry(node: VFSNode, path: string): void {
    const nameLower = node.name.toLowerCase();
    const pathLower = path.toLowerCase();
    const contentLower = node.content ? node.content.toLowerCase() : undefined;
    if (contentLower) this.contentCount++;

    const isHidden =
      node.name.startsWith('.') ||
      node.name.endsWith('~') ||
      pathLower.includes('/.');
    const isSystem =
      SYSTEM_TOP_PATH_RE.test(pathLower) ||
      (node.owner === 'root' && pathLower !== '/home' && pathLower !== '/mnt');

    const entry: IndexedNode = {
      id: node.id,
      name: node.name,
      nameLower,
      path,
      pathLower,
      parentId: node.parentId,
      type: node.type,
      size: node.size,
      ext: node.ext,
      modifiedAt: node.modifiedAt,
      permissions: node.permissions,
      isHidden,
      isSystem,
      content: node.content,
      contentLower,
    };
    this.entries.set(node.id, entry);

    const pathGrams = extractTrigrams(pathLower);
    for (const g of pathGrams) {
      let bucket = this.nameTrigrams.get(g);
      if (!bucket) {
        bucket = new Set();
        this.nameTrigrams.set(g, bucket);
      }
      bucket.add(node.id);
    }

    if (contentLower && contentLower.length >= 3) {
      const bodyGrams = extractTrigrams(contentLower);
      for (const g of bodyGrams) {
        let bucket = this.contentTrigrams.get(g);
        if (!bucket) {
          bucket = new Set();
          this.contentTrigrams.set(g, bucket);
        }
        bucket.add(node.id);
      }
    }
  }

  get size(): number {
    return this.entries.size;
  }

  get contentIndexedSize(): number {
    return this.contentCount;
  }

  search(rawQuery: string, options: SearchQueryOptions = {}): SearchResponse {
    const t0 = performance.now();
    // A limit of Infinity means no cap (used for directory browsing without a
    // text query). hits.slice(0, Infinity) returns every match.
    const limit = options.limit ?? 120;
    const searchContent = options.searchContent ?? true;
    const scopePrefix =
      options.scopePathPrefix && options.scopePathPrefix !== '/' ? options.scopePathPrefix.toLowerCase() : null;

    const parsed = parseSearchQuery(rawQuery);
    const effectiveCategory =
      parsed.categoryFilter ?? (options.fileType && options.fileType !== 'all' ? options.fileType : null);
    const effectiveMinModified = parsed.minModified ?? resolveDatePreset(options.dateModified);
    const effectiveMaxModified = parsed.maxModified;
    const { minSize: presetMinSize, maxSize: presetMaxSize } = resolveSizePreset(options.sizeRange);
    const effectiveMinSize = parsed.minSize ?? presetMinSize;
    const effectiveMaxSize = parsed.maxSize ?? presetMaxSize;
    const useContent = searchContent || parsed.forceContent;

    const term = parsed.textTerm;
    let candidateIds: Iterable<string>;

    if (parsed.globMatchers.length > 0) {
      // Extract longest literal chunk >= 3 chars from globs to narrow via trigram index first
      const trigramSeed = extractGlobLiteralTrigrams(parsed.globRawTokens);
      if (trigramSeed.length > 0) {
        candidateIds = intersectTrigramIndex(this.nameTrigrams, trigramSeed);
      } else {
        candidateIds = this.entries.keys();
      }
    } else if (term.length >= 3) {
      const qGrams = Array.from(extractTrigrams(term));
      const nameMatches = intersectTrigramIndex(this.nameTrigrams, qGrams);
      if (useContent) {
        const contentMatches = intersectTrigramIndex(this.contentTrigrams, qGrams);
        const union = new Set<string>(nameMatches);
        for (const id of contentMatches) union.add(id);
        candidateIds = union;
      } else {
        candidateIds = nameMatches;
      }
    } else {
      candidateIds = this.entries.keys();
    }

    let candidatesChecked = 0;
    const hits: SearchHit[] = [];

    for (const id of candidateIds) {
      candidatesChecked++;
      const entry = this.entries.get(id);
      if (!entry) continue;

      if (scopePrefix && !entry.pathLower.startsWith(`${scopePrefix}/`) && entry.pathLower !== scopePrefix) {
        continue;
      }
      if (options.includeHidden === false && entry.isHidden) continue;
      if (options.includeSystem === false && entry.isSystem) continue;
      if (parsed.extFilter && entry.ext !== parsed.extFilter) continue;
      if (effectiveCategory && !matchesCategory(entry, effectiveCategory)) continue;
      if (effectiveMinSize !== null && entry.size < effectiveMinSize) continue;
      if (effectiveMaxSize !== null && entry.size > effectiveMaxSize) continue;
      if (effectiveMinModified !== null && entry.modifiedAt < effectiveMinModified) continue;
      if (effectiveMaxModified !== null && entry.modifiedAt > effectiveMaxModified) continue;

      // Match all glob wildcard patterns (e.g. *.txt, krypt*.sh, *.tar.gz)
      if (parsed.globMatchers.length > 0) {
        let allGlobsMatch = true;
        for (const gm of parsed.globMatchers) {
          const target = gm.matchPath ? entry.pathLower : entry.nameLower;
          if (!gm.regex.test(target)) {
            allGlobsMatch = false;
            break;
          }
        }
        if (!allGlobsMatch) continue;
      }

      let matchSource: SearchHit['matchSource'] = 'filter';
      let contentSnippet: string | undefined;
      let score = 0;

      if (term.length > 0) {
        const nameIdx = entry.nameLower.indexOf(term);
        const pathIdx = entry.pathLower.indexOf(term);
        const inName = nameIdx !== -1 || pathIdx !== -1;

        let contentIdx = -1;
        if (useContent && entry.contentLower) {
          contentIdx = entry.contentLower.indexOf(term);
        }
        const inContent = contentIdx !== -1;

        if (parsed.forceContent && !inContent) continue;
        if (!inName && !inContent) continue;

        if (inName && inContent) matchSource = 'both';
        else if (inContent) matchSource = 'content';
        else matchSource = 'name';

        if (entry.nameLower === term) score += 140;
        else if (nameIdx === 0) score += 95;
        else if (nameIdx > 0) score += 65;
        else if (pathIdx !== -1) score += 35;

        if (inContent && entry.content) {
          score += 40;
          contentSnippet = extractSnippet(entry.content, contentIdx, term.length);
        }
      } else {
        score += parsed.globMatchers.length > 0 ? 50 : 10;
      }

      if (entry.type === 'dir') score += 6;
      score -= Math.min(20, entry.name.length * 0.2);

      hits.push({
        id: entry.id,
        name: entry.name,
        path: entry.path,
        parentId: entry.parentId,
        type: entry.type,
        size: entry.size,
        ext: entry.ext,
        modifiedAt: entry.modifiedAt,
        permissions: entry.permissions,
        score,
        matchSource,
        contentSnippet,
      });
    }

    hits.sort((a, b) => b.score - a.score || b.modifiedAt - a.modifiedAt || a.name.localeCompare(b.name));
    const elapsedMs = Number((performance.now() - t0).toFixed(3));

    return {
      hits: hits.slice(0, limit),
      elapsedMs,
      indexedCount: this.entries.size,
      contentIndexedCount: this.contentCount,
      candidatesChecked,
    };
  }
}

function globToRegex(glob: string): { regex: RegExp; matchPath: boolean } {
  const matchPath = glob.includes('/');
  const escaped = glob
    .toLowerCase()
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*')
    .replace(/\?/g, '.');
  return {
    regex: new RegExp(`^${escaped}$`, 'i'),
    matchPath,
  };
}

function extractGlobLiteralTrigrams(globs: string[]): string[] {
  const grams = new Set<string>();
  for (const g of globs) {
    const chunks = g.toLowerCase().split(/[*?]+/);
    for (const chunk of chunks) {
      if (chunk.length >= 3) {
        for (const tg of extractTrigrams(chunk)) {
          grams.add(tg);
        }
      }
    }
  }
  return Array.from(grams);
}

function intersectTrigramIndex(index: Map<string, Set<string>>, grams: string[]): string[] {
  if (grams.length === 0) return [];
  const sets: Set<string>[] = [];
  for (const g of grams) {
    const bucket = index.get(g);
    if (!bucket || bucket.size === 0) return [];
    sets.push(bucket);
  }
  sets.sort((a, b) => a.size - b.size);
  const smallest = sets[0];
  const out: string[] = [];
  for (const id of smallest) {
    let ok = true;
    for (let i = 1; i < sets.length; i++) {
      if (!sets[i].has(id)) {
        ok = false;
        break;
      }
    }
    if (ok) out.push(id);
  }
  return out;
}

function extractSnippet(content: string, matchIdx: number, len: number): string {
  const start = Math.max(0, matchIdx - 28);
  const end = Math.min(content.length, matchIdx + len + 44);
  const slice = content.slice(start, end).replace(/\s+/g, ' ').trim();
  return `${start > 0 ? '…' : ''}${slice}${end < content.length ? '…' : ''}`;
}

function extractTrigrams(input: string): Set<string> {
  const grams = new Set<string>();
  if (input.length < 3) return grams;
  for (let i = 0; i <= input.length - 3; i++) {
    grams.add(input.slice(i, i + 3));
  }
  return grams;
}

function matchesCategory(entry: IndexedNode, cat: FileCategoryFilter): boolean {
  if (cat === 'all') return true;
  if (cat === 'dir') return entry.type === 'dir';
  if (cat === 'file') return entry.type === 'file';
  if (entry.type !== 'file') return false;
  if (cat === 'code') return CODE_EXTS.has(entry.ext);
  if (cat === 'doc') return DOC_EXTS.has(entry.ext);
  if (cat === 'archive') return ARCHIVE_EXTS.has(entry.ext);
  if (cat === 'script') return SCRIPT_EXTS.has(entry.ext) || entry.permissions.includes('x');
  if (cat === 'encrypted') return entry.ext === 'klock' || entry.ext === 'gpg' || entry.ext === 'enc';
  return true;
}

function resolveDatePreset(preset?: DateModifiedFilter): number | null {
  if (!preset || preset === 'any') return null;
  const now = Date.now();
  if (preset === 'today') return now - 24 * 60 * 60 * 1000;
  if (preset === '7d') return now - 7 * 24 * 60 * 60 * 1000;
  if (preset === '30d') return now - 30 * 24 * 60 * 60 * 1000;
  return null;
}

function resolveSizePreset(preset?: SizeRangeFilter): { minSize: number | null; maxSize: number | null } {
  if (!preset || preset === 'any') return { minSize: null, maxSize: null };
  if (preset === 'lt10kb') return { minSize: null, maxSize: 10 * 1024 };
  if (preset === '10kb_1mb') return { minSize: 10 * 1024, maxSize: 1024 * 1024 };
  if (preset === 'gt1mb') return { minSize: 1024 * 1024, maxSize: null };
  if (preset === 'gt100mb') return { minSize: 100 * 1024 * 1024, maxSize: null };
  return { minSize: null, maxSize: null };
}

function parseSizeLiteral(raw: string): number | null {
  const m = /^(\d+(?:\.\d+)?)(b|kb|mb|gb)?$/i.exec(raw.trim());
  if (!m) return null;
  const num = parseFloat(m[1]);
  const unit = (m[2] ?? 'b').toLowerCase();
  const mult = unit === 'gb' ? 1024 ** 3 : unit === 'mb' ? 1024 ** 2 : unit === 'kb' ? 1024 : 1;
  return Math.round(num * mult);
}

function parseSearchQuery(raw: string): {
  textTerm: string;
  extFilter: string | null;
  categoryFilter: FileCategoryFilter | null;
  minSize: number | null;
  maxSize: number | null;
  minModified: number | null;
  maxModified: number | null;
  forceContent: boolean;
  globMatchers: { regex: RegExp; matchPath: boolean }[];
  globRawTokens: string[];
} {
  let extFilter: string | null = null;
  let categoryFilter: FileCategoryFilter | null = null;
  let minSize: number | null = null;
  let maxSize: number | null = null;
  let minModified: number | null = null;
  let maxModified: number | null = null;
  let forceContent = false;
  const textParts: string[] = [];
  const globMatchers: { regex: RegExp; matchPath: boolean }[] = [];
  const globRawTokens: string[] = [];

  for (const token of raw.trim().split(/\s+/)) {
    if (!token) continue;
    const lower = token.toLowerCase();
    if (lower.startsWith('ext:')) {
      extFilter = lower.slice(4).replace(/^\./, '');
    } else if (lower.includes('*') || lower.includes('?')) {
      globRawTokens.push(lower);
      globMatchers.push(globToRegex(lower));
    } else if (lower.startsWith('type:')) {
      const val = lower.slice(5);
      if (val === 'folder' || val === 'dir') categoryFilter = 'dir';
      else if (val === 'file' || val === 'code' || val === 'doc' || val === 'archive' || val === 'script' || val === 'encrypted') {
        categoryFilter = val;
      }
    } else if (lower.startsWith('size:>')) {
      const v = parseSizeLiteral(lower.slice(6));
      if (v !== null) minSize = v;
    } else if (lower.startsWith('size:<')) {
      const v = parseSizeLiteral(lower.slice(6));
      if (v !== null) maxSize = v;
    } else if (lower.startsWith('>')) {
      const v = parseSizeLiteral(lower.slice(1));
      if (v !== null) minSize = v;
    } else if (lower.startsWith('<')) {
      const v = parseSizeLiteral(lower.slice(1));
      if (v !== null) maxSize = v;
    } else if (lower.startsWith('modified:') || lower.startsWith('date:')) {
      const val = lower.split(':')[1] ?? '';
      if (val === 'today' || val === '7d' || val === '30d') {
        minModified = resolveDatePreset(val);
      } else if (val.startsWith('>')) {
        const ts = Date.parse(val.slice(1));
        if (!Number.isNaN(ts)) minModified = ts;
      } else if (val.startsWith('<')) {
        const ts = Date.parse(val.slice(1));
        if (!Number.isNaN(ts)) maxModified = ts;
      }
    } else if (lower === 'in:content') {
      forceContent = true;
    } else if (lower.startsWith('content:')) {
      forceContent = true;
      const word = lower.slice(8);
      if (word) textParts.push(word);
    } else {
      textParts.push(lower);
    }
  }

  return {
    textTerm: textParts.join(' '),
    extFilter,
    categoryFilter,
    minSize,
    maxSize,
    minModified,
    maxModified,
    forceContent,
    globMatchers,
    globRawTokens,
  };
}
