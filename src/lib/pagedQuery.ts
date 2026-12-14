import { useCallback, useEffect, useRef, useState } from 'react';
import { limit, onSnapshot, query, startAfter } from 'firebase/firestore';
import type { DocumentData, Query, QueryDocumentSnapshot } from 'firebase/firestore';

// A live Firestore list read a page at a time (Firebase code: import only from
// lazy chunks). Each page is its own live query starting after the last doc
// shown, so "Show more" reads only the next page, and each page reads again
// only the docs that change.

type Snap = QueryDocumentSnapshot<DocumentData>;

interface PageState {
  docs: Snap[];
  /**
   * Docs pushed off the end of this page by newer ones arriving above (the
   * page has a limit). The next page starts after where this one ended, so
   * they would otherwise drop out of the list; kept here, newest first.
   */
  spill: Snap[];
  full: boolean;
}

export interface Paged<T> {
  items: T[];
  /** The first page has arrived. */
  loaded: boolean;
  /** Older docs may exist: the last page came back full. */
  more: boolean;
  loadingMore: boolean;
  loadMore: () => void;
  error: string | null;
}

/**
 * `make` returns the ordered query (orderBy, no limit); `key` names it: a new
 * key starts again from the first page, null reads nothing. `toItem` maps a
 * doc to an item, or null to leave it out (e.g. a tombstone).
 */
export function usePagedQuery<T>(
  key: string | null,
  make: () => Query<DocumentData>,
  pageSize: number,
  toItem: (data: DocumentData, id: string) => T | null,
): Paged<T> {
  const makeRef = useRef(make);
  useEffect(() => { makeRef.current = make; });
  const subs = useRef<(() => void)[]>([]);
  const [state, setState] = useState<{ key: string; pages: (PageState | undefined)[]; requested: number; error: string | null } | null>(null);

  const subscribe = useCallback((k: string, index: number, after: Snap | null) => {
    const base = makeRef.current();
    const q = after ? query(base, startAfter(after), limit(pageSize)) : query(base, limit(pageSize));
    subs.current[index] = onSnapshot(q, snap => {
      setState(prev => {
        const s = prev && prev.key === k ? prev : { key: k, pages: [], requested: 1, error: null };
        const changes = snap.docChanges();
        const added = changes.filter(c => c.type === 'added').length;
        // Removed from the tail of a full page while newer docs arrived: pushed off, not deleted.
        const pushed = snap.size >= pageSize
          ? changes.filter(c => c.type === 'removed' && c.oldIndex >= pageSize - added)
            .sort((a, b) => a.oldIndex - b.oldIndex).map(c => c.doc)
          : [];
        const live = new Set(snap.docs.map(d => d.id));
        const spill = [...pushed, ...(s.pages[index]?.spill ?? [])].filter(d => !live.has(d.id));
        const pages = [...s.pages];
        pages[index] = { docs: snap.docs, spill, full: snap.size >= pageSize };
        return { ...s, pages };
      });
    }, e => setState(prev => (prev && prev.key === k ? { ...prev, error: e.message } : { key: k, pages: [], requested: 1, error: e.message })));
  }, [pageSize]);

  useEffect(() => {
    if (key === null) return;
    const list: (() => void)[] = [];
    subs.current = list;
    subscribe(key, 0, null);
    return () => { list.forEach(u => u?.()); };
  }, [key, subscribe]);

  const current = key !== null && state?.key === key ? state : null;
  const pages = current?.pages ?? [];
  const seen = new Set<string>();
  const ordered: Snap[] = [];
  for (const p of pages) {
    for (const d of [...(p?.docs ?? []), ...(p?.spill ?? [])]) {
      if (!seen.has(d.id)) { seen.add(d.id); ordered.push(d); }
    }
  }
  const arrived = pages.filter(Boolean).length;
  const requested = current?.requested ?? 1;
  const loaded = !!pages[0];
  const loadingMore = loaded && arrived < requested;
  const more = loaded && !loadingMore && !!pages[requested - 1]?.full;

  const loadMore = () => {
    if (key === null || !more) return;
    const last = ordered.at(-1);
    if (!last) return;
    setState(s => (s && s.key === key ? { ...s, requested: s.requested + 1 } : s));
    subscribe(key, requested, last);
  };

  const items: T[] = [];
  for (const d of ordered) {
    const item = toItem(d.data(), d.id);
    if (item !== null) items.push(item);
  }
  return { items, loaded, more, loadingMore, loadMore, error: current?.error ?? null };
}
