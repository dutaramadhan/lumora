export interface ProductContent {
  name: string | null;
  description: string | null;
  specifications: Array<{ label: string; value: string }> | null;
}
export interface ProductRow {
  id: string;
  slug: string;
  version: number;
  draft_revision_id: string | null;
  published_revision_id: string | null;
}
export interface ContentRevision {
  id: string;
  content: ProductContent;
}
