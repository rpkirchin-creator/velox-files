export type VFSNodeType = 'dir' | 'file';

export interface VFSNode {
  id: string;
  name: string;
  parentId: string | null;
  type: VFSNodeType;
  size: number;
  permissions: string;
  owner: string;
  group: string;
  modifiedAt: number;
  ext: string;
  content?: string;
  trashed?: boolean;
  originalParentId?: string;
}

export interface VFSState {
  nodes: Record<string, VFSNode>;
  childrenMap: Record<string, string[]>;
  rootId: string;
  homeId: string;
  trashId: string;
  scriptsDirId: string;
}

export type FileCategoryFilter = 'all' | 'dir' | 'file' | 'code' | 'doc' | 'archive' | 'script' | 'encrypted';
export type DateModifiedFilter = 'any' | 'today' | '7d' | '30d';
export type SizeRangeFilter = 'any' | 'lt10kb' | '10kb_1mb' | 'gt1mb' | 'gt100mb';

export interface SearchQueryOptions {
  scopePathPrefix?: string;
  searchContent?: boolean;
  includeHidden?: boolean;
  includeSystem?: boolean;
  fileType?: FileCategoryFilter;
  dateModified?: DateModifiedFilter;
  sizeRange?: SizeRangeFilter;
  limit?: number;
}

export interface SearchHit {
  id: string;
  name: string;
  path: string;
  parentId: string | null;
  type: VFSNodeType;
  size: number;
  ext: string;
  modifiedAt: number;
  permissions: string;
  score: number;
  matchSource: 'name' | 'content' | 'both' | 'filter';
  contentSnippet?: string;
}

export interface SearchResponse {
  hits: SearchHit[];
  elapsedMs: number;
  indexedCount: number;
  contentIndexedCount: number;
  candidatesChecked: number;
}
