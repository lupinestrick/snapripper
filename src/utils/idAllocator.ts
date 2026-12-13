/**
 * Process-wide ID allocator for synthetic Sidebery tabs / group headers.
 *
 * Several call sites used to build IDs from a *local* counter plus
 * `Date.now()`. When the same pipeline ran once per panel within the same
 * millisecond, different panels produced identical IDs. Those IDs later break
 * Map lookups, selection, undo and Sidebery import.
 *
 * This allocator keeps a module-level sequence and a `seen` set, so every
 * generated ID is unique for the lifetime of the process.
 */

export type IdAllocator = (prefix: string) => string;

let sequence = 0;

export function createIdAllocator(
  existingIds?: Iterable<string | number>
): IdAllocator {
  const localExisting = new Set<string>();
  if (existingIds) {
    for (const id of existingIds) {
      localExisting.add(String(id));
    }
  }

  return (prefix: string): string => {
    for (;;) {
      sequence += 1;
      const candidate = `${prefix}_${sequence.toString(36)}_${Date.now().toString(
        36
      )}${Math.random().toString(36).slice(2, 6)}`;
      if (!localExisting.has(candidate)) {
        localExisting.add(candidate);
        return candidate;
      }
    }
  };
}

/** Collect all node ids (recursively) so generated ids never collide. */
export function collectIdsFromNodes(
  nodes: ReadonlyArray<{ id: string; children?: readonly unknown[] }>
): string[] {
  const ids: string[] = [];
  const walk = (
    list: ReadonlyArray<{ id: string; children?: readonly unknown[] }>
  ) => {
    for (const node of list) {
      ids.push(String(node.id));
      if (Array.isArray(node.children) && node.children.length > 0) {
        walk(
          node.children as ReadonlyArray<{
            id: string;
            children?: readonly unknown[];
          }>
        );
      }
    }
  };
  walk(nodes);
  return ids;
}

/** Test-only: reset the process-wide sequence. */
export function resetIdAllocatorForTests(): void {
  sequence = 0;
}